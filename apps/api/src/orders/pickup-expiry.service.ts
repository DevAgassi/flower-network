import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { and, asc, eq, lte } from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { OrderTransitions } from './order-transitions.service.js';
import { orders } from './orders.schema.js';

/** Orders read per round, each expired in its own transaction. */
export const PICKUP_EXPIRY_BATCH = 100;

/**
 * Expires ready pickup orders nobody collected in time (ORD-03): sweeps
 * `orders.pickup_expires_at` every minute and applies `expire_pickup`, which
 * releases the reservations. Runs where the outbox relay runs, like
 * `CartCleanup`. The deadline is a column, so a Redis loss or a missed
 * minute only delays the expiry.
 */
@Injectable()
export class PickupExpiry {
  private readonly logger = new Logger(PickupExpiry.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly transitions: OrderTransitions,
    private readonly config: AppConfigService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'order-pickup-expiry' })
  async run(): Promise<number> {
    if (this.config.get('OUTBOX_RELAY', { infer: true }) === 'off') return 0;
    return this.expireDue(new Date());
  }

  /** Expires every order due at `now`, batch by batch; returns how many. */
  async expireDue(now: Date): Promise<number> {
    let expired = 0;
    try {
      for (;;) {
        const due = await this.db
          .select({ id: orders.id })
          .from(orders)
          .where(
            and(
              eq(orders.state, 'ready_for_pickup'),
              lte(orders.pickupExpiresAt, now),
            ),
          )
          .orderBy(asc(orders.pickupExpiresAt))
          .limit(PICKUP_EXPIRY_BATCH);
        let done = 0;
        for (const { id } of due) {
          if (await this.expireOne(id, now)) done += 1;
        }
        expired += done;
        if (due.length < PICKUP_EXPIRY_BATCH || done === 0) break;
      }
    } catch (err) {
      this.logger.warn(
        `Pickup expiry failed after ${expired} orders: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (expired) this.logger.log(`Expired ${expired} pickup orders`);
    return expired;
  }

  private async expireOne(id: string, now: Date): Promise<boolean> {
    try {
      return await this.db.transaction(async (tx) => {
        const locked = await tx
          .select({ id: orders.id })
          .from(orders)
          .where(
            and(
              eq(orders.id, id),
              eq(orders.state, 'ready_for_pickup'),
              lte(orders.pickupExpiresAt, now),
            ),
          )
          .for('update', { skipLocked: true });
        if (!locked.length) return false;
        await this.transitions.changeState(tx, id, 'expire_pickup', null);
        return true;
      });
    } catch (err) {
      this.logger.warn(
        `Order ${id} was not expired: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }
}
