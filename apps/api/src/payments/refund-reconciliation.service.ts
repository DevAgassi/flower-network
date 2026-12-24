import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { and, asc, eq, gt, inArray, lte } from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { SettingsService } from '../settings/settings.service.js';
import type { PaymentReference } from './payment-provider.js';
import { PaymentProviders } from './payment-providers.js';
import { payments, type RefundRow, refunds } from './payments.schema.js';
import { RefundsService } from './refunds.service.js';

/** A younger refund may still be waiting for the provider's first answer. */
export const REFUND_RECONCILE_AFTER_MINUTES = 2;

/** Refunds read per page; one run reads at most `MAX_PAGES` pages. */
const BATCH = 50;
const MAX_PAGES = 10;

export interface RefundReconcileResult {
  /** Refunds the provider was asked about. */
  checked: number;
  /** Refunds settled `completed` or `failed` from the provider's answer. */
  settled: number;
}

/**
 * Settles `pending` refunds whose outcome the provider can tell later
 * (PAY-04): every five minutes asks `fetchRefundStatus`, or
 * `fetchRefundedTotal` of a provider that knows only the sum of a payment's
 * refunds (PAY-05). Only a final answer settles; a refund the provider does
 * not know yet stays `pending`, because the request may still be on its way,
 * and a person may resolve it. Nothing is ever sent again. Providers with
 * neither (LiqPay does not report refunds) are left to a person. Runs where
 * the outbox relay runs, like `PaymentReconciliation`.
 */
@Injectable()
export class RefundReconciliation {
  private readonly logger = new Logger(RefundReconciliation.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly providers: PaymentProviders,
    private readonly refunds: RefundsService,
    private readonly settings: SettingsService,
    private readonly config: AppConfigService,
  ) {}

  @Cron('*/5 * * * *', { name: 'refund-reconciliation' })
  async run(): Promise<RefundReconcileResult | null> {
    if (this.config.get('OUTBOX_RELAY', { infer: true }) === 'off') return null;
    return this.reconcile(new Date());
  }

  /** Checks the refunds due at `now`, oldest first, page by page. */
  async reconcile(now: Date): Promise<RefundReconcileResult> {
    const result: RefundReconcileResult = { checked: 0, settled: 0 };
    const names = this.providers
      .enabled()
      .filter((p) => p.fetchRefundStatus ?? p.fetchRefundedTotal)
      .map((p) => p.name);
    if (names.length === 0) return result;
    const olderThan = new Date(
      now.getTime() - REFUND_RECONCILE_AFTER_MINUTES * 60_000,
    );
    /** Payments whose sum was asked for: one answer covers all their refunds. */
    const summed = new Set<string>();
    try {
      const { currency } = await this.settings.get();
      let after: string | undefined;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        // Ids are UUIDv7, so their order is the order of creation.
        const rows = await this.db
          .select({ refund: refunds, providerRef: payments.providerRef })
          .from(refunds)
          .innerJoin(payments, eq(payments.id, refunds.paymentId))
          .where(
            and(
              eq(refunds.state, 'pending'),
              inArray(refunds.provider, names),
              lte(refunds.createdAt, olderThan),
              after ? gt(refunds.id, after) : undefined,
            ),
          )
          .orderBy(asc(refunds.id))
          .limit(BATCH);
        for (const { refund, providerRef } of rows) {
          result.checked += 1;
          try {
            const provider = this.providers.get(refund.provider)!;
            if (provider.fetchRefundStatus) {
              const status = await provider.fetchRefundStatus({
                refundId: refund.id,
                paymentId: refund.paymentId,
                providerRef,
                amount: refund.amount,
                currency,
              });
              if (status.status === 'unknown') continue;
              await this.refunds.settle(refund.id, status, null);
              result.settled += 1;
            } else if (!summed.has(refund.paymentId)) {
              summed.add(refund.paymentId);
              result.settled += await this.settleBySum(
                { paymentId: refund.paymentId, providerRef },
                (payment) => provider.fetchRefundedTotal!(payment),
              );
            }
          } catch (err) {
            this.logger.warn(
              `Refund ${refund.id} was not reconciled: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
        if (rows.length < BATCH) break;
        after = rows[rows.length - 1]!.refund.id;
      }
    } catch (err) {
      this.logger.warn(
        `Refund reconciliation stopped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (result.settled) {
      this.logger.log(`Reconciled ${result.settled} refunds`);
    }
    return result;
  }

  /**
   * Completes every pending refund of a payment when the provider returned
   * exactly what we have completed plus all that is pending. With any other
   * sum it cannot be told which refund went, so nothing is settled.
   *
   * The refunds are read after the provider answered: one that starts or ends
   * in between only makes the sums differ, and the next run looks again.
   */
  private async settleBySum(
    payment: PaymentReference,
    fetchTotal: (payment: PaymentReference) => Promise<bigint | null>,
  ): Promise<number> {
    const returned = await fetchTotal(payment);
    if (returned === null) return 0;
    const rows = await this.db
      .select()
      .from(refunds)
      .where(eq(refunds.paymentId, payment.paymentId));
    const pending = rows.filter((r) => r.state === 'pending');
    const completed = rows.filter((r) => r.state === 'completed');
    if (returned !== sum(completed) + sum(pending)) return 0;
    for (const { id } of pending) {
      await this.refunds.settle(
        id,
        { status: 'completed', providerRef: null },
        null,
      );
    }
    return pending.length;
  }
}

function sum(rows: RefundRow[]): bigint {
  return rows.reduce((total, row) => total + row.amount, 0n);
}
