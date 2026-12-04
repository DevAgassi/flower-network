import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { and, asc, inArray, lt, ne, sql } from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { paymentEvents } from './payments.schema.js';

/**
 * How long the raw provider payload of a webhook is kept. It may carry the
 * payer's masked card, phone, name and IP; it is only needed to investigate
 * a payment or answer a chargeback, and card schemes open chargebacks up to
 * about 120 days after a payment. The financial record (`payments`, and the
 * event row without its payload) is kept.
 */
export const PAYMENT_EVENT_PAYLOAD_RETENTION_DAYS = 180;

/** Events cleared per statement. */
export const PAYMENT_EVENT_RETENTION_BATCH = 1000;

const DAY_MS = 86_400_000;

/**
 * Clears the payload of `payment_events` older than the retention period
 * (PAY-02): once a day the payload becomes `{}`; provider, event key,
 * status, outcome and the payment link stay, so the history of an attempt
 * and the duplicate check survive. Runs where the outbox relay runs.
 */
@Injectable()
export class PaymentEventRetention {
  private readonly logger = new Logger(PaymentEventRetention.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly config: AppConfigService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: 'payment-event-retention' })
  async run(): Promise<number> {
    if (this.config.get('OUTBOX_RELAY', { infer: true }) === 'off') return 0;
    return this.clearPayloads(new Date());
  }

  /** Clears every payload received before the period ending at `now`; returns how many. */
  async clearPayloads(now: Date): Promise<number> {
    const before = new Date(
      now.getTime() - PAYMENT_EVENT_PAYLOAD_RETENTION_DAYS * DAY_MS,
    );
    let cleared = 0;
    try {
      for (;;) {
        const due = this.db
          .select({ id: paymentEvents.id })
          .from(paymentEvents)
          .where(
            and(
              lt(paymentEvents.receivedAt, before),
              ne(paymentEvents.payload, sql`'{}'::jsonb`),
            ),
          )
          .orderBy(asc(paymentEvents.receivedAt))
          .limit(PAYMENT_EVENT_RETENTION_BATCH);
        const rows = await this.db
          .update(paymentEvents)
          .set({ payload: {} })
          .where(inArray(paymentEvents.id, due))
          .returning({ id: paymentEvents.id });
        cleared += rows.length;
        if (rows.length < PAYMENT_EVENT_RETENTION_BATCH) break;
      }
    } catch (err) {
      this.logger.warn(
        `Payment event retention failed after ${cleared} events: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (cleared) this.logger.log(`Cleared ${cleared} payment event payloads`);
    return cleared;
  }
}
