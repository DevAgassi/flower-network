import { exactLocale } from '@flower/i18n';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { Counter, Registry } from '@prometheus-io/client';
import { and, eq, sql } from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import { FiscalDocuments } from '../fiscal/fiscal-documents.service.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import {
  type AwaitingPayment,
  OrderTransitions,
} from '../orders/order-transitions.service.js';
import { OnlinePaymentGate } from '../orders/online-payment-gate.js';
import { OrderPaymentTotals } from '../orders/order-payment-totals.js';
import { StateChanges } from '../state-changes/state-changes.service.js';
import { MoneySourceRegistry } from '../settings/money-source.registry.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  InvalidWebhookError,
  type ParsedWebhook,
  type PaymentOutcome,
  type PaymentProvider,
  type ProviderPaymentResult,
  type ProviderStatus,
  type WebhookRequest,
} from './payment-provider.js';
import { PaymentProviders } from './payment-providers.js';
import { type PaymentRow, paymentEvents, payments } from './payments.schema.js';

/** An open attempt without a redirect URL older than this is checked at the provider. */
export const ORPHAN_AFTER_MS = 60_000;

/** `payments.provider` of a payment taken at the counter. */
export const COUNTER_PROVIDER = 'pos';

/** What `start` takes from the request body. */
export interface StartPaymentOptions {
  provider?: string;
  locale?: string;
}

/** `payment_webhooks_total{outcome}`: the stored outcomes plus the two that store nothing. */
type WebhookMetricOutcome =
  | 'completed'
  | 'failed'
  | 'pending'
  | 'ignored'
  | 'mismatch'
  | 'duplicate'
  | 'invalid';

type Opened = {
  order: AwaitingPayment;
  payment: PaymentRow;
  fresh: boolean;
};

/**
 * Payment attempts of orders (PAY-01, PAY-02). `start` opens an online
 * payment for a guest's order at one of the enabled providers; `settle` /
 * `settleIn` is the one path that records an outcome and moves the order
 * (through `OrderTransitions`), for the provider's immediate answer, its
 * webhooks (`handleWebhook`) and reconciliation.
 *
 * Locks: `start` takes the order row, then inserts the payment; `settle`
 * takes the payment row, then the order row. `start` never waits for a
 * payment row lock, so the two orders cannot deadlock.
 */
@Injectable()
export class PaymentsService implements OnModuleInit {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly webhooks: Counter<'provider' | 'outcome'>;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly providers: PaymentProviders,
    private readonly transitions: OrderTransitions,
    private readonly settings: SettingsService,
    private readonly moneySources: MoneySourceRegistry,
    private readonly config: AppConfigService,
    private readonly onlinePayment: OnlinePaymentGate,
    private readonly paymentTotals: OrderPaymentTotals,
    private readonly stateChanges: StateChanges,
    private readonly fiscal: FiscalDocuments,
    registry: Registry,
  ) {
    this.webhooks = new Counter({
      name: 'payment_webhooks_total',
      help: 'Payment provider webhooks by provider and what became of them',
      labelNames: ['provider', 'outcome'],
      registers: [registry],
    });
  }

  onModuleInit(): void {
    // New orders may choose `online` only when a provider can take them.
    this.onlinePayment.register(
      async () => (await this.methods()).providers.length > 0,
    );
    // `orders.payment_total` is what the order's completed payments add up to.
    this.paymentTotals.register(async (tx, orderId) => {
      const [row] = await tx
        .select({
          paid: sql<string>`coalesce(sum(${payments.amount}), 0)::text`,
        })
        .from(payments)
        .where(
          and(eq(payments.orderId, orderId), eq(payments.state, 'completed')),
        );
      return BigInt(row!.paid);
    });
    // Payment amounts are in the network currency: any payment locks it.
    this.moneySources.register('payments', async () => {
      const rows = await this.db
        .select({ one: sql<number>`1` })
        .from(payments)
        .limit(1);
      return rows.length > 0;
    });
  }

  /**
   * What the storefront may offer: `online` when a provider accepts the
   * network currency, and those providers' names (default first).
   */
  async methods(): Promise<{
    methods: ('online' | 'in_store')[];
    providers: string[];
  }> {
    const { currency } = await this.settings.get();
    const providers = this.providers.available(currency).map((p) => p.name);
    return {
      methods: providers.length ? ['online', 'in_store'] : ['in_store'],
      providers,
    };
  }

  /**
   * Opens an online payment for the outstanding amount of the guest's order.
   * Idempotent while an attempt is open: a repeated call returns the same
   * `pending` payment instead of opening a second provider session, whatever
   * provider it asked for. The one exception is an open attempt without a
   * redirect URL older than a minute (the app crashed before the provider
   * answered): it is checked at the provider and, when final or unknown
   * there, settled so a new attempt can open. The provider is called outside
   * any transaction, so a slow provider holds no lock. `400` unknown
   * provider or locale; `404` unknown token; `409` online payment off or the
   * order does not await a payment (`OrderTransitions.lockAwaitingPayment`);
   * `502` the provider failed (the attempt is `failed`, the customer may
   * retry).
   */
  async start(
    orderToken: string,
    options: StartPaymentOptions = {},
  ): Promise<PaymentRow> {
    const { currency } = await this.settings.get();
    const available = this.providers.available(currency);
    if (available.length === 0) {
      throw new ConflictException('Online payment is not available');
    }
    const provider =
      options.provider === undefined
        ? available[0]!
        : available.find((p) => p.name === options.provider);
    if (!provider) throw new BadRequestException('Unknown payment provider');
    const locale =
      options.locale === undefined
        ? this.config.get('DEFAULT_LOCALE', { infer: true })
        : exactLocale(
            options.locale,
            this.config.get('LOCALES', { infer: true }),
          );
    if (!locale) throw new BadRequestException('Unsupported locale');
    const returnUrl = `${this.config.get('STOREFRONT_URL', { infer: true })}/${locale}/orders/${encodeURIComponent(orderToken)}?payment=return`;

    const first = await this.open(orderToken, provider);
    if (first.fresh) {
      return this.createAtProvider(
        first,
        provider,
        currency,
        locale,
        returnUrl,
      );
    }
    const checked = await this.checkOrphan(first.payment);
    if (checked.reopen === false) return checked.payment;
    // The orphan is settled `failed`: open a new attempt (once).
    const second = await this.open(orderToken, provider);
    if (second.fresh) {
      return this.createAtProvider(
        second,
        provider,
        currency,
        locale,
        returnUrl,
      );
    }
    return second.payment;
  }

  /** Locks the order and returns its open attempt, or inserts a new one. */
  private async open(
    orderToken: string,
    provider: PaymentProvider,
  ): Promise<Opened> {
    return this.db.transaction(async (tx) => {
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
      await this.stateChanges.record(tx, {
        orderId: order.id,
        entityType: 'payment',
        entityId: payment!.id,
        field: 'state',
        previousState: null,
        nextState: payment!.state,
        event: null,
        userId: null,
      });
      return { order, payment: payment!, fresh: true };
    });
  }

  /** Calls the provider for a fresh attempt and records what it answered. */
  private async createAtProvider(
    opened: Opened,
    provider: PaymentProvider,
    currency: string,
    locale: string,
    returnUrl: string,
  ): Promise<PaymentRow> {
    const { order, payment } = opened;
    let result: ProviderPaymentResult;
    try {
      result = await provider.createPayment({
        paymentId: payment.id,
        orderNumber: order.number,
        amount: payment.amount,
        currency,
        expiresAt: order.paymentExpiresAt,
        returnUrl,
        language: locale,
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
        // attempt stays `pending`; `start` or the reconciliation settles it.
        this.logger.error(
          `Payment ${payment.id} could not be marked failed: ${settleErr instanceof Error ? settleErr.message : String(settleErr)}`,
        );
      }
      throw new BadGatewayException('The payment provider is not available');
    }
    if (result.status !== 'pending') return this.settle(payment.id, result);

    // The customer finishes at the provider; its webhook settles.
    // A webhook may already have settled it: the update then matches nothing.
    const [updated] = await this.db
      .update(payments)
      .set({ providerRef: result.providerRef, redirectUrl: result.redirectUrl })
      .where(and(eq(payments.id, payment.id), eq(payments.state, 'pending')))
      .returning();
    return updated ?? this.get(payment.id);
  }

  /**
   * An open attempt that never got a redirect URL and is older than
   * `ORPHAN_AFTER_MS` is asked about at its provider (outside any
   * transaction). `reopen: true` = it is now `failed`, open a new attempt.
   * Anything unclear (no `fetchStatus`, provider off, error, still pending)
   * leaves the attempt as it is.
   */
  private async checkOrphan(
    payment: PaymentRow,
  ): Promise<{ reopen: false; payment: PaymentRow } | { reopen: true }> {
    const asIs = { reopen: false, payment } as const;
    if (
      payment.redirectUrl !== null ||
      Date.now() - payment.createdAt.getTime() < ORPHAN_AFTER_MS
    ) {
      return asIs;
    }
    const provider = this.providers.get(payment.provider);
    if (!provider?.fetchStatus) return asIs;
    let status;
    try {
      status = await provider.fetchStatus({
        paymentId: payment.id,
        providerRef: payment.providerRef,
      });
    } catch (err) {
      this.logger.warn(
        `Status of payment ${payment.id} is unknown: ${err instanceof Error ? err.message : String(err)}`,
      );
      return asIs;
    }
    if (status.status === 'pending') return asIs;
    const settled =
      status.status === 'not_found'
        ? await this.settle(payment.id, {
            status: 'failed',
            providerRef: null,
            reason: 'abandoned',
          })
        : await this.settleFromStatus(payment, status);
    if (!settled) return asIs;
    return settled.state === 'failed'
      ? { reopen: true }
      : { reopen: false, payment: settled };
  }

  /**
   * Settles an attempt from the provider's status answer (orphan check,
   * reconciliation). A completion whose amount or currency differs from the
   * attempt is not settled: logged as an error, `null` returned, the attempt
   * stays `pending` for a person to look at.
   */
  async settleFromStatus(
    payment: PaymentRow,
    status: Extract<ProviderStatus, { status: 'completed' | 'failed' }>,
  ): Promise<PaymentRow | null> {
    if (status.status === 'failed') return this.settle(payment.id, status);
    const { currency } = await this.settings.get();
    if (status.amount !== payment.amount || status.currency !== currency) {
      this.logger.error(
        `Provider status of payment ${payment.id}: amount or currency differs; not settled`,
      );
      return null;
    }
    return this.settle(payment.id, {
      status: 'completed',
      providerRef: status.providerRef,
    });
  }

  /**
   * Handles a provider's webhook (`POST /payments/webhooks/:provider`). The
   * provider verifies it (`400` when invalid, nothing stored); the event row
   * and the settle share one transaction, so a failure rolls both back and
   * the provider retries, while a repeat hits the unique `(provider,
   * event_key)` and does nothing. An event for an unknown attempt is stored
   * `ignored`; one whose amount or currency differs from the attempt is
   * stored `mismatch`, logged as an error and not settled. `404` unknown or
   * disabled provider. Returns the answer the provider expects, if it expects
   * one; a repeat gets it too, or the provider would never stop.
   */
  async handleWebhook(
    providerName: string,
    request: WebhookRequest,
  ): Promise<Record<string, unknown> | undefined> {
    const provider = this.providers.get(providerName);
    if (!provider) throw new NotFoundException('Unknown payment provider');
    let event: ParsedWebhook;
    try {
      event = await provider.parseWebhook(request);
    } catch (err) {
      if (!(err instanceof InvalidWebhookError)) throw err;
      this.count(provider.name, 'invalid');
      throw new BadRequestException('Invalid webhook');
    }
    const { currency } = await this.settings.get();
    const outcome = await this.db.transaction((tx) =>
      this.recordEvent(tx, provider.name, event, currency),
    );
    this.count(provider.name, outcome);
    return event.reply;
  }

  private async recordEvent(
    tx: Transaction,
    providerName: string,
    event: ParsedWebhook,
    currency: string,
  ): Promise<WebhookMetricOutcome> {
    let payment: PaymentRow | undefined;
    if (event.paymentId) {
      // A payment of another provider is as unknown as a missing one. Locked
      // before the event insert: the insert's foreign key takes a share lock
      // on the payment, and two webhooks holding it would deadlock on the
      // `FOR UPDATE` of `settleIn`.
      [payment] = await tx
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.id, event.paymentId),
            eq(payments.provider, providerName),
          ),
        )
        .for('update');
    }
    let outcome: Exclude<WebhookMetricOutcome, 'duplicate' | 'invalid'> =
      payment ? event.outcome : 'ignored';
    if (
      payment &&
      (outcome === 'completed' || outcome === 'failed') &&
      ((event.amount !== null && event.amount !== payment.amount) ||
        (event.currency !== null && event.currency !== currency))
    ) {
      outcome = 'mismatch';
    }
    const [inserted] = await tx
      .insert(paymentEvents)
      .values({
        provider: providerName,
        eventKey: event.eventKey,
        paymentId: payment?.id ?? null,
        status: event.status,
        outcome,
        payload: event.payload,
      })
      .onConflictDoNothing()
      .returning({ id: paymentEvents.id });
    if (!inserted) return 'duplicate';

    if (!payment) {
      if (event.outcome !== 'ignored') {
        this.logger.warn(
          `Webhook ${providerName} ${event.eventKey} names no payment of ours`,
        );
      }
    } else if (outcome === 'mismatch') {
      this.logger.error(
        `Webhook ${providerName} ${event.eventKey}: amount or currency differs from payment ${payment.id}; not settled`,
      );
    } else if (outcome === 'completed') {
      await this.settleIn(tx, payment.id, {
        status: 'completed',
        providerRef: event.providerRef,
      });
    } else if (outcome === 'failed') {
      await this.settleIn(tx, payment.id, {
        status: 'failed',
        providerRef: event.providerRef,
        reason: event.reason ?? `provider status ${event.status}`,
      });
    }
    return outcome;
  }

  private count(provider: string, outcome: WebhookMetricOutcome): void {
    this.webhooks.inc({ provider, outcome });
  }

  /**
   * Records the outcome of an attempt and moves the order, in one
   * transaction: `completed` adds the amount to the order (`pay` once
   * covered, then the automatic confirm of an online order); `failed` marks
   * the order's payment `failed`. Idempotent: a settled payment is returned
   * unchanged (a late or repeated webhook cannot pay twice or undo a
   * payment), with one exception: `completed` after `failed` is recorded,
   * because the money was taken.
   */
  async settle(
    paymentId: string,
    outcome: PaymentOutcome,
  ): Promise<PaymentRow> {
    return this.db.transaction((tx) => this.settleIn(tx, paymentId, outcome));
  }

  /** `settle` inside the caller's transaction (the webhook's event transaction). */
  async settleIn(
    tx: Transaction,
    paymentId: string,
    outcome: PaymentOutcome,
  ): Promise<PaymentRow> {
    const [payment] = await tx
      .select()
      .from(payments)
      .where(eq(payments.id, paymentId))
      .for('update');
    if (!payment) throw new NotFoundException('Payment not found');
    // A completion after a failure is still recorded: the money was taken
    // (a retry on the provider's page after a declined card, or an attempt
    // reconciled as abandoned that was paid after all). Nothing else may
    // change a settled payment.
    const lateCompletion =
      payment.state === 'failed' && outcome.status === 'completed';
    if (payment.state !== 'pending' && !lateCompletion) return payment;
    if (lateCompletion) {
      this.logger.warn(`Payment ${payment.id} completed after it had failed`);
    }
    const [settled] = await tx
      .update(payments)
      .set({
        state: outcome.status,
        providerRef: outcome.providerRef ?? payment.providerRef,
        settledAt: new Date(),
      })
      .where(eq(payments.id, paymentId))
      .returning();
    await this.stateChanges.record(tx, {
      orderId: payment.orderId,
      entityType: 'payment',
      entityId: payment.id,
      field: 'state',
      previousState: payment.state,
      nextState: outcome.status,
      event: outcome.status,
      userId: null,
    });
    if (outcome.status === 'completed') {
      await this.transitions.recordPayment(tx, payment.orderId, null);
      // Lock order: payment, order, online shift. Only provider payments
      // reach here (counter payments use `recordCounterPayment`); the guard
      // keeps a counter payment off the online register for good.
      if (payment.provider !== COUNTER_PROVIDER) {
        await this.fiscal.recordOnlineReceipt(tx, {
          kind: 'sale',
          orderId: payment.orderId,
          paymentId: payment.id,
          refundId: null,
          returnAuthorizationId: null,
          amount: payment.amount,
          paymentProvider: payment.provider,
          paymentRef: settled!.providerRef,
          userId: null,
        });
      }
    } else {
      // The reason comes from the provider, not from the customer.
      this.logger.warn(`Payment ${payment.id} failed: ${outcome.reason}`);
      await this.transitions.recordPaymentFailure(tx, payment.orderId);
    }
    return settled!;
  }

  /**
   * Records money taken at the counter (POS-01): a `completed` payment
   * with provider `pos` (cash, or the shop's bank terminal; no provider is
   * called), its `state_changes` row, then the order learns about it through
   * `OrderTransitions.recordPayment`. Runs in the caller's transaction. The
   * amount is the whole order total today (no split payment).
   */
  async recordCounterPayment(
    tx: Transaction,
    input: {
      orderId: string;
      method: 'pos_cash' | 'pos_card';
      amount: bigint;
      /**
       * Signed cash rounding (POS-07): the drawer takes `amount + cashRounding`.
       * Must be 0 for `pos_card`.
       */
      cashRounding: bigint;
      actor: string | null;
    },
  ): Promise<PaymentRow> {
    if (input.method === 'pos_card' && input.cashRounding !== 0n) {
      throw new Error('A card payment has no cash rounding');
    }
    const [payment] = await tx
      .insert(payments)
      .values({
        orderId: input.orderId,
        method: input.method,
        provider: COUNTER_PROVIDER,
        amount: input.amount,
        cashRounding: input.cashRounding,
        state: 'completed',
        settledAt: new Date(),
      })
      .returning();
    await this.stateChanges.record(tx, {
      orderId: input.orderId,
      entityType: 'payment',
      entityId: payment!.id,
      field: 'state',
      previousState: null,
      nextState: payment!.state,
      event: null,
      userId: input.actor,
    });
    await this.transitions.recordPayment(tx, input.orderId, input.actor);
    return payment!;
  }

  /** The payments of an order, oldest first. */
  async listForOrder(
    orderId: string,
    db: Database | Transaction = this.db,
  ): Promise<PaymentRow[]> {
    return db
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
