import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AppConfigService } from '../config/app-config.module.js';
import { CART_REPOSITORY, type CartRepository } from './cart.repository.js';

/** Carts deleted per statement, so no statement holds locks for long. */
export const CART_CLEANUP_BATCH = 1000;

/**
 * Deletes expired carts with their lines (ADR-9). Runs where the outbox relay
 * runs (the worker in production), like the inbox prune; deleting is
 * idempotent, so several workers doing it at once is harmless. Expired carts
 * are already invisible, so a late or failed run changes nothing for
 * customers.
 */
@Injectable()
export class CartCleanup {
  private readonly logger = new Logger(CartCleanup.name);

  constructor(
    @Inject(CART_REPOSITORY) private readonly carts: CartRepository,
    private readonly config: AppConfigService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'cart-expired-cleanup' })
  async run(): Promise<number> {
    if (this.config.get('OUTBOX_RELAY', { infer: true }) === 'off') return 0;
    return this.deleteExpired(new Date());
  }

  /** Deletes every cart expired at `now`, batch by batch; returns how many. */
  async deleteExpired(now: Date): Promise<number> {
    let removed = 0;
    try {
      for (;;) {
        const n = await this.carts.deleteExpired(now, CART_CLEANUP_BATCH);
        removed += n;
        if (n < CART_CLEANUP_BATCH) break;
      }
      if (removed) this.logger.log(`Deleted ${removed} expired carts`);
    } catch (err) {
      // A failed run must not crash the process; it runs again next hour.
      this.logger.warn(
        `Cart cleanup failed after ${removed} carts: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return removed;
  }
}
