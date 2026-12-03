import {
  BadGatewayException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DATABASE, type Database } from '../database/database.module.js';
import { OrderTransitions } from '../orders/order-transitions.service.js';
import { MoneySourceRegistry } from '../settings/money-source.registry.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  PAYMENT_PROVIDER,
  type PaymentOutcome,
  type PaymentProvider,
  type ProviderPaymentResult,
} from './payment-provider.js';
import { type PaymentRow, payments } from './payments.schema.js';

/**
 * Payment attempts of orders (PAY-01). `start` opens an online payment for a
 * guest's order; `settle` is the one path that records an outcome and moves
 * the order (through `OrderTransitions`), for the immediate answer of the
 * provider now and for its webhooks later (PAY-02).
 *
 * Locks: `start` takes the order row, then inserts the payment; `settle`
 * takes the payment row, then the order row. `start` never waits for a
 * payment row lock, so the two orders cannot deadlock.
 */
@Injectable()
export class PaymentsService implements OnModuleInit {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
    private readonly transitions: OrderTransitions,
    private readonly settings: SettingsService,
    private readonly moneySources: MoneySourceRegistry,
  ) {}

  onModuleInit(): void {
    // Payment amounts are in the network currency: any payment locks it.
    this.moneySources.register('payments', async () => {
      const rows = await this.db
        .select({ one: sql<number>`1` })
        .from(payments)
        .limit(1);
      return rows.length > 0;
    });
  }

  /** Whether customers can choose to pay online (a provider is configured). */
  get onlineAvailable(): boolean {
    return this.provider !== null;
  }

  /**
   * Opens an online payment for the outstanding amount of the guest's order.
   * Idempotent while an attempt is open: a repeated call returns the same
   * `pending` payment instead of opening a second provider session. The
   * provider is called outside any transaction, so a slow provider holds no
   * lock. `404` unknown token; `409` online payment off or the order does
   * not await a payment (`OrderTransitions.lockAwaitingPayment`); `502` the
   * provider failed (the attempt is `failed`, the customer may retry).
   */
  async start(orderToken: string): Promise<PaymentRow> {
    const provider = this.provider;
    if (!provider) {
      throw new ConflictException('Online payment is not available');
    }
    const opened = await this.db.transaction(async (tx) => {
      const order = await this.transitions.lockAwaitingPayment(
        tx,
        orderToken,
        new Date(),
      );
      const [open] = await tx
        .select()
        .from(payments)
        .where(
          and(eq(payments.orderId, order.id), eq(payments.state, 'pending')),
        );
      if (open) return { order, payment: open, fresh: false };
      const [payment] = await tx
        .insert(payments)
        .values({
          orderId: order.id,
          method: 'online_card',
          provider: provider.name,
          amount: order.outstanding,
        })
        .returning();
      return { order, payment: payment!, fresh: true };
    });
    const { order, payment } = opened;
    if (!opened.fresh) return payment;

    const { currency } = await this.settings.get();
    let result: ProviderPaymentResult;
    try {
      result = await provider.createPayment({
        paymentId: payment.id,
        orderNumber: order.number,
        amount: payment.amount,
        currency,
        expiresAt: order.paymentExpiresAt,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      try {
        await this.settle(payment.id, {
          status: 'failed',
          providerRef: null,
          reason: `provider error: ${reason}`,
        });
      } catch (settleErr) {
        // The customer still gets the provider's 502, not this error. The
        // attempt stays `pending` until PAY-02 reconciles open attempts.
        this.logger.error(
          `Payment ${payment.id} could not be marked failed: ${settleErr instanceof Error ? settleErr.message : String(settleErr)}`,
        );
      }
      throw new BadGatewayException('The payment provider is not available');
    }
    if (result.status !== 'pending') return this.settle(payment.id, result);

    // The customer finishes at the provider; its webhook settles (PAY-02).
    // A webhook may already have settled it: the update then matches nothing.
    const [updated] = await this.db
      .update(payments)
      .set({ providerRef: result.providerRef, redirectUrl: result.redirectUrl })
      .where(and(eq(payments.id, payment.id), eq(payments.state, 'pending')))
      .returning();
    return updated ?? this.get(payment.id);
  }

  /**
   * Records the outcome of an attempt and moves the order, in one
   * transaction: `completed` adds the amount to the order (`pay` once
   * covered, then the automatic confirm of an online order); `failed` marks
   * the order's payment `failed`. Idempotent: a payment already settled is
   * returned unchanged, whatever the new outcome says (a late or repeated
   * webhook cannot pay twice or undo a payment).
   */
  async settle(
    paymentId: string,
    outcome: PaymentOutcome,
  ): Promise<PaymentRow> {
    return this.db.transaction(async (tx) => {
      const [payment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.id, paymentId))
        .for('update');
      if (!payment) throw new NotFoundException('Payment not found');
      if (payment.state !== 'pending') return payment;
      const [settled] = await tx
        .update(payments)
        .set({
          state: outcome.status,
          providerRef: outcome.providerRef ?? payment.providerRef,
          settledAt: new Date(),
        })
        .where(eq(payments.id, paymentId))
        .returning();
      if (outcome.status === 'completed') {
        await this.transitions.recordPayment(
          tx,
          payment.orderId,
          payment.amount,
          null,
        );
      } else {
        // The reason comes from the provider, not from the customer.
        this.logger.warn(`Payment ${payment.id} failed: ${outcome.reason}`);
        await this.transitions.recordPaymentFailure(tx, payment.orderId);
      }
      return settled!;
    });
  }

  /** The payments of an order, oldest first. */
  async listForOrder(orderId: string): Promise<PaymentRow[]> {
    return this.db
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .orderBy(payments.createdAt, payments.id);
  }

  private async get(id: string): Promise<PaymentRow> {
    const [payment] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.id, id));
    if (!payment) throw new NotFoundException('Payment not found');
    return payment;
  }
}
