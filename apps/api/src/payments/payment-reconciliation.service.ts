import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { and, asc, eq, gt, lte, or } from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { PaymentProviders } from './payment-providers.js';
import { payments } from './payments.schema.js';
import { PaymentsService } from './payments.service.js';

/** A `pending` attempt is asked about at its provider after this long. */
export const RECONCILE_AFTER_MINUTES = 10;

/**
 * An attempt the provider does not know after this long is `abandoned`: past
 * any order's payment deadline (15 minutes), so the customer cannot be
 * paying any more.
 */
export const ABANDON_AFTER_MINUTES = 30;

/** Attempts read per page; one run reads at most `RECONCILE_MAX_PAGES` pages. */
export const RECONCILE_BATCH = 50;
export const RECONCILE_MAX_PAGES = 10;

const MINUTE_MS = 60_000;

export interface ReconcileResult {
  /** Attempts the provider was asked about. */
  checked: number;
  /** Attempts settled `completed` or `failed` from the provider's answer. */
  settled: number;
  /** Attempts settled `failed` because the provider does not know them. */
  abandoned: number;
}

/**
 * Settles `pending` attempts whose webhook never came (PAY-02): every five
 * minutes asks the provider (`fetchStatus`) about attempts older than ten
 * minutes. A final answer is settled; an attempt the provider does not know
 * is `failed` as `abandoned` once it is older than thirty minutes; a status
 * still `pending` is left alone, because the money may yet arrive. Runs where
 * the outbox relay runs, like `PaymentExpiry`. Providers without
 * `fetchStatus` (they answer synchronously) are skipped.
 */
@Injectable()
export class PaymentReconciliation {
  private readonly logger = new Logger(PaymentReconciliation.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly providers: PaymentProviders,
    private readonly payments: PaymentsService,
    private readonly config: AppConfigService,
  ) {}

  @Cron('*/5 * * * *', { name: 'payment-reconciliation' })
  async run(): Promise<ReconcileResult | null> {
    if (this.config.get('OUTBOX_RELAY', { infer: true }) === 'off') return null;
    return this.reconcile(new Date());
  }

  /** Checks the attempts due at `now`, oldest first, page by page. */
  async reconcile(now: Date): Promise<ReconcileResult> {
    const result: ReconcileResult = { checked: 0, settled: 0, abandoned: 0 };
    const olderThan = new Date(
      now.getTime() - RECONCILE_AFTER_MINUTES * MINUTE_MS,
    );
    const abandonBefore = new Date(
      now.getTime() - ABANDON_AFTER_MINUTES * MINUTE_MS,
    );
    let after: { createdAt: Date; id: string } | undefined;
    try {
      for (let page = 0; page < RECONCILE_MAX_PAGES; page += 1) {
        const rows = await this.db
          .select()
          .from(payments)
          .where(
            and(
              eq(payments.state, 'pending'),
              lte(payments.createdAt, olderThan),
              after
                ? or(
                    gt(payments.createdAt, after.createdAt),
                    and(
                      eq(payments.createdAt, after.createdAt),
                      gt(payments.id, after.id),
                    ),
                  )
                : undefined,
            ),
          )
          .orderBy(asc(payments.createdAt), asc(payments.id))
          .limit(RECONCILE_BATCH);
        for (const payment of rows) {
          const provider = this.providers.get(payment.provider);
          if (!provider?.fetchStatus) continue;
          result.checked += 1;
          try {
            const status = await provider.fetchStatus({
              paymentId: payment.id,
              providerRef: payment.providerRef,
            });
            if (status.status === 'completed' || status.status === 'failed') {
              if (await this.payments.settleFromStatus(payment, status)) {
                result.settled += 1;
              }
            } else if (
              status.status === 'not_found' &&
              payment.createdAt <= abandonBefore
            ) {
              await this.payments.settle(payment.id, {
                status: 'failed',
                providerRef: null,
                reason: 'abandoned',
              });
              result.abandoned += 1;
            }
          } catch (err) {
            this.logger.warn(
              `Payment ${payment.id} was not reconciled: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
        if (rows.length < RECONCILE_BATCH) break;
        const last = rows[rows.length - 1]!;
        after = { createdAt: last.createdAt, id: last.id };
      }
    } catch (err) {
      this.logger.warn(
        `Payment reconciliation stopped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (result.settled || result.abandoned) {
      this.logger.log(
        `Reconciled ${result.settled} payments, abandoned ${result.abandoned}`,
      );
    }
    return result;
  }
}
