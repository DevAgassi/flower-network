import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { and, asc, eq, isNotNull, lte, notInArray } from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { OrderNotifier } from './order-notifier.service.js';
import { orders } from './orders.schema.js';
import { PICKUP_REMINDER_MIN_LEFT_MS } from './pickup-reminder.js';

/** Orders read per round, each handled in its own transaction. */
export const PICKUP_REMINDER_BATCH = 100;

/** What happened to one due order. */
type ReminderOutcome = 'sent' | 'dropped' | 'skipped';

/**
 * Reminds customers that their ready pickup order expires soon (NTF-04):
 * sweeps `orders.pickup_reminder_at` every minute, queues the message through
 * `OrderNotifier` and clears the column, so an order is looked at once. Runs
 * where the outbox relay runs, like `PickupExpiry`. A reminder that is late
 * (less than 15 minutes before the deadline) is dropped, not sent.
 */
@Injectable()
export class PickupReminder {
  private readonly logger = new Logger(PickupReminder.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly notifier: OrderNotifier,
    private readonly config: AppConfigService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'order-pickup-reminder' })
  async run(): Promise<number> {
    if (this.config.get('OUTBOX_RELAY', { infer: true }) === 'off') return 0;
    return this.remindDue(new Date());
  }

  /** Handles every reminder due at `now`, batch by batch; returns how many were queued. */
  async remindDue(now: Date): Promise<number> {
    let queued = 0;
    // Locked or failed rows stay due; left out of later rounds of this run so
    // they cannot hold back the orders behind them. The next run retries them.
    const skipped: string[] = [];
    try {
      for (;;) {
        const due = await this.db
          .select({ id: orders.id })
          .from(orders)
          .where(
            and(
              eq(orders.state, 'ready_for_pickup'),
              isNotNull(orders.pickupReminderAt),
              lte(orders.pickupReminderAt, now),
              skipped.length ? notInArray(orders.id, skipped) : undefined,
            ),
          )
          .orderBy(asc(orders.pickupReminderAt))
          .limit(PICKUP_REMINDER_BATCH);
        // Sent and dropped rows both leave the queue; only sent ones are returned.
        for (const { id } of due) {
          const outcome = await this.remindOne(id, now);
          if (outcome === 'sent') queued += 1;
          if (outcome === 'skipped') skipped.push(id);
        }
        // Every row read is now cleared or excluded, so each round makes progress.
        if (due.length < PICKUP_REMINDER_BATCH) break;
      }
    } catch (err) {
      this.logger.warn(
        `Pickup reminders failed after ${queued} queued: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (queued) this.logger.log(`Queued ${queued} pickup reminders`);
    return queued;
  }

  private async remindOne(id: string, now: Date): Promise<ReminderOutcome> {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(orders)
          .where(
            and(
              eq(orders.id, id),
              eq(orders.state, 'ready_for_pickup'),
              isNotNull(orders.pickupReminderAt),
              lte(orders.pickupReminderAt, now),
            ),
          )
          .for('update', { skipLocked: true });
        if (!row) return 'skipped';
        const left = (row.pickupExpiresAt?.getTime() ?? 0) - now.getTime();
        const inTime = left >= PICKUP_REMINDER_MIN_LEFT_MS;
        // Nothing is queued when no channel reaches the customer.
        const queued = inTime && (await this.notifier.pickupReminder(tx, row));
        await tx
          .update(orders)
          .set({ pickupReminderAt: null })
          .where(eq(orders.id, id));
        return queued ? 'sent' : 'dropped';
      });
    } catch (err) {
      this.logger.warn(
        `Order ${id} was not reminded: ${err instanceof Error ? err.message : String(err)}`,
      );
      return 'skipped';
    }
  }
}
