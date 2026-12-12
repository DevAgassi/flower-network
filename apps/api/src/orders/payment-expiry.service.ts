import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { and, asc, eq, isNotNull, lte, ne } from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { OrderTransitions } from './order-transitions.service.js';
import { orders } from './orders.schema.js';

/**
 * How long an online order holds its stock while waiting for payment
 * (docs/modules/orders/order-states.md). A constant, not a setting.
 */
export const ONLINE_PAYMENT_HOLD_MINUTES = 15;

/** Unpaid online orders past their deadline at `now`. */
const dueAt = (now: Date) => [
  eq(orders.state, 'placed'),
  isNotNull(orders.paymentExpiresAt),
  lte(orders.paymentExpiresAt, now),
  ne(orders.paymentState, 'paid'),
];

/** Orders read per round, each expired in its own transaction. */
export const PAYMENT_EXPIRY_BATCH = 100;

/**
 * Cancels online orders nobody paid in time (PAY-01): sweeps
 * `orders.payment_expires_at` every minute and applies `cancel` (system
 * actor), which releases the reservations. Same pattern as `PickupExpiry`;
 * runs where the outbox relay runs. The deadline is a column, so a Redis
 * loss or a missed minute only delays the cancel. A paid order has no
 * deadline and is never touched.
 */
@Injectable()
export class PaymentExpiry {
  private readonly logger = new Logger(PaymentExpiry.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly transitions: OrderTransitions,
    private readonly config: AppConfigService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'order-payment-expiry' })
  async run(): Promise<number> {
    if (this.config.get('OUTBOX_RELAY', { infer: true }) === 'off') return 0;
    return this.expireDue(new Date());
  }

  /** Cancels every order due at `now`, batch by batch; returns how many. */
  async expireDue(now: Date): Promise<number> {
    let expired = 0;
    try {
      for (;;) {
        const due = await this.db
          .select({ id: orders.id })
          .from(orders)
          .where(and(...dueAt(now)))
          .orderBy(asc(orders.paymentExpiresAt))
          .limit(PAYMENT_EXPIRY_BATCH);
        let done = 0;
        for (const { id } of due) {
          if (await this.expireOne(id, now)) done += 1;
        }
        expired += done;
        if (due.length < PAYMENT_EXPIRY_BATCH || done === 0) break;
      }
    } catch (err) {
      this.logger.warn(
        `Payment expiry failed after ${expired} orders: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (expired) this.logger.log(`Cancelled ${expired} unpaid orders`);
    return expired;
  }

  private async expireOne(id: string, now: Date): Promise<boolean> {
    try {
      return await this.db.transaction(async (tx) => {
        const locked = await tx
          .select({ id: orders.id })
          .from(orders)
          .where(and(eq(orders.id, id), ...dueAt(now)))
          .for('update', { skipLocked: true });
        if (!locked.length) return false;
        await this.transitions.changeState(tx, id, 'cancel', null);
        return true;
      });
    } catch (err) {
      this.logger.warn(
        `Order ${id} was not cancelled: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }
}
