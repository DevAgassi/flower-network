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
import { roundCash } from '@flower/i18n';
import { Counter, Registry } from '@prometheus-io/client';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { FiscalDocuments } from '../fiscal/fiscal-documents.service.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { assertLocationAccess } from '../identity/location-scope.js';
import { UsersService } from '../identity/users.service.js';
import { toPage } from '../openapi/pagination.contract.js';
import type { OrderRow } from '../orders/orders.schema.js';
import { OrderPaymentTotals } from '../orders/order-payment-totals.js';
import { OrderTransitions } from '../orders/order-transitions.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { ReturnsService } from '../orders/returns.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { StateChanges } from '../state-changes/state-changes.service.js';
import { CounterRefundDrawer } from './counter-refund-drawer.js';
import { PaymentProviders } from './payment-providers.js';
import {
  type PaymentRow,
  payments,
  type RefundRow,
  refunds,
} from './payments.schema.js';
import { COUNTER_PROVIDER } from './payments.service.js';
import {
  checkRefund,
  REFUND_REASONS,
  type RefundContext,
  refundLimit,
  type RefundReason,
} from './refund-limits.js';
import type { RefundState } from './payments.schema.js';

/** Codes of the `409`s and the `502` of refunds. */
export const REFUND_UNAVAILABLE = 'refund_unavailable';
export const REFUND_NOT_PENDING = 'refund_not_pending';
export const REFUND_OUTCOME_UNKNOWN = 'refund_outcome_unknown';
export const RETURN_NOT_RECEIVED = 'return_not_received';
export const IDEMPOTENCY_KEY_REUSED = 'idempotency_key_reused';
export const INSUFFICIENT_CASH = 'insufficient_cash';
/** A cash amount that rounds to 0 at the counter (POS-07): take the card. */
export const CASH_ROUNDS_TO_ZERO = 'cash_rounds_to_zero';
export const PAYMENT_NOT_REFUNDABLE = 'payment_not_refundable';

const MAX_TEXT = 500;

/** What `create` takes from the request body (ids already parsed). */
export interface NewRefund {
  paymentId: string;
  amount: bigint;
  reason: RefundReason;
  returnId?: string;
  note?: string;
}

/** The final outcome of a refund, as `settle` takes it. */
export type RefundOutcome =
  | { status: 'completed'; providerRef: string | null }
  | { status: 'failed'; reason: string };

export interface StaffRef {
  id: string;
  name: string;
}

export interface RefundView {
  refund: RefundRow;
  orderNumber: string;
  paymentMethod: PaymentRow['method'];
  returnNumber: number | null;
  createdBy: StaffRef;
  resolvedBy: StaffRef | null;
}

export interface RefundPage {
  items: RefundView[];
  nextCursor: string | null;
}

/** What is left to refund to one payment, and per reason (`null`: not allowed now). */
export interface RefundablePayment {
  payment: PaymentRow;
  refunded: bigint;
  refundable: bigint;
  limits: Record<RefundReason, bigint | null>;
}

export interface OrderRefunds {
  refunds: RefundView[];
  payments: RefundablePayment[];
}

type Metric = 'completed' | 'failed' | 'unknown';

function conflict(code: string, message: string, extra: object = {}): never {
  throw new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code,
    message,
    ...extra,
  });
}

function isUniqueViolation(error: unknown): boolean {
  const { code, cause } = error as { code?: string; cause?: { code?: string } };
  return (cause?.code ?? code) === '23505';
}

/**
 * Refunds (PAY-03): money sent back for one completed payment. The only
 * writer of `refunds.state`. An online payment goes back through the
 * provider that took it (the call is made outside any transaction), a
 * counter payment at the counter inside the store's open cash shift. The
 * order learns about a completed refund only through
 * `OrderTransitions.recordRefund`. This service reads only `payments` and
 * `refunds`; orders, returns and the drawer come through their services and
 * the `CounterRefundDrawer` port.
 *
 * Locks, always in this order: the store's cash shift (counter refunds
 * only, the handover's order), then the order row, then the refund row.
 * `create` takes the order row and inserts the refund, never locking an
 * existing refund row; `settle` / `resolve` take the refund row, then the
 * order row (inside `recordRefund`). `create` never waits for a refund
 * row, so the two orders cannot form a cycle. The idempotency lookup of
 * `create` runs once before any lock (a plain repeat, also after the shift
 * closed) and again after the order lock, so two parallel requests with one
 * key serialize and the second finds the first's row.
 *
 * A provider that throws leaves the refund `pending` (the money may or may
 * not have gone): it counts against every limit until `RefundReconciliation`
 * learns the outcome from the provider or a person resolves it (`resolve`).
 */
@Injectable()
export class RefundsService implements OnModuleInit {
  private readonly logger = new Logger(RefundsService.name);
  private readonly outcomes: Counter<'provider' | 'outcome'>;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly providers: PaymentProviders,
    private readonly transitions: OrderTransitions,
    private readonly returns: ReturnsService,
    private readonly orders: OrdersService,
    private readonly drawer: CounterRefundDrawer,
    private readonly stateChanges: StateChanges,
    private readonly settings: SettingsService,
    private readonly paymentTotals: OrderPaymentTotals,
    private readonly users: UsersService,
    private readonly fiscal: FiscalDocuments,
    registry: Registry,
  ) {
    this.outcomes = new Counter({
      name: 'refunds_total',
      help: 'Refunds by provider and outcome (unknown: the provider did not answer)',
      labelNames: ['provider', 'outcome'],
      registers: [registry],
    });
  }

  onModuleInit(): void {
    // `orders.refund_total` is what the order's completed refunds add up to.
    this.paymentTotals.registerRefunds(async (tx, orderId) => {
      const [row] = await tx
        .select({
          paid: sql<string>`coalesce(sum(${refunds.amount}), 0)::text`,
        })
        .from(refunds)
        .where(
          and(eq(refunds.orderId, orderId), eq(refunds.state, 'completed')),
        );
      return BigInt(row!.paid);
    });
  }

  /**
   * Refunds money of one payment of the order. `404` unknown order, `400`
   * unknown payment or return or a missing return / note, `403` outside the
   * user's stores, `409` for a refusal of the limits, `refund_unavailable`,
   * `shift_not_open`, `insufficient_cash`, `return_not_received` and
   * `idempotency_key_reused`; `502 refund_outcome_unknown` when the provider
   * did not answer (the refund stays `pending`). A repeat of `key` returns
   * the stored refund and never calls the provider again.
   */
  async create(
    user: AuthenticatedUser,
    orderNumber: string,
    key: string,
    input: NewRefund,
  ): Promise<RefundRow> {
    const note = input.note?.trim() || undefined;
    if (input.reason === 'compensation' && !note) {
      throw new BadRequestException(
        'A note is required for the reason "compensation"',
      );
    }
    if ((input.reason === 'return') !== (input.returnId !== undefined)) {
      throw new BadRequestException(
        'A return goes with the reason "return" and with no other',
      );
    }
    const request = {
      ...input,
      note,
      paymentId: input.paymentId.toLowerCase(),
      returnId: input.returnId?.toLowerCase(),
    };
    const order = await this.transitions.findByNumber(this.db, orderNumber);
    assertLocationAccess(user, order.locationId);
    const payment = await this.readPayment(this.db, request.paymentId);
    if (!payment || payment.orderId !== order.id) {
      throw new BadRequestException('Unknown payment');
    }
    // A repeat returns the stored refund before any lock or check, so it
    // still answers after the shift closed (as a repeated counter sale does).
    // The lookup under the order's lock stays: it catches parallel repeats.
    const earlier = await this.replayOf(this.db, key, order, payment);
    if (earlier) return earlier;
    return payment.provider === COUNTER_PROVIDER
      ? this.createCounter(user, order, payment, key, request)
      : this.createOnline(user, order, payment, key, request);
  }

  /**
   * A counter payment goes back at the counter: one transaction, the store's
   * shift first (`409 shift_not_open`), then the order, the idempotency
   * lookup, the validation and the cash check (a cash payout is rounded to the
   * shift's step; `409 cash_rounds_to_zero`, `409 insufficient_cash` against
   * the payout), then the completed refund, its
   * cash operation and the order's update.
   */
  private async createCounter(
    user: AuthenticatedUser,
    order: OrderRow,
    payment: PaymentRow,
    key: string,
    input: NewRefund,
  ): Promise<RefundRow> {
    const { refund, fresh } = await this.db.transaction(async (tx) => {
      const shift = await this.drawer.lockForRefund(tx, order.locationId);
      const locked = await this.transitions.lockForRefund(tx, order.number);
      const replay = await this.replayOf(tx, key, locked, payment);
      if (replay) return { refund: replay, fresh: false };
      const current = await this.freshPayment(tx, payment.id);
      await this.validate(tx, locked, current, input);
      // Cash goes back rounded to the open shift's step (POS-07): the drawer
      // pays out `payout`, the refund keeps the exact amount.
      const cash = payment.method === 'pos_cash';
      const payout = cash
        ? roundCash(input.amount, shift.cashRoundingStep)
        : input.amount;
      if (cash && payout === 0n) {
        conflict(
          CASH_ROUNDS_TO_ZERO,
          'The refund rounds to 0 in cash: refund a larger amount',
        );
      }
      if (cash && payout > shift.expectedCash) {
        conflict(
          INSUFFICIENT_CASH,
          'The refund is larger than the expected cash in the drawer',
          { expectedCash: shift.expectedCash.toString() },
        );
      }
      const cashRounding = payout - input.amount;
      const row = await this.insert(tx, user, locked, current, key, input, {
        state: 'completed',
        settledAt: new Date(),
        cashRounding,
      });
      await this.stateChanges.record(tx, {
        orderId: locked.id,
        entityType: 'refund',
        entityId: row.id,
        field: 'state',
        previousState: null,
        nextState: 'completed',
        event: null,
        userId: user.id,
      });
      await this.drawer.record(tx, {
        shiftId: shift.shiftId,
        refundId: row.id,
        paymentId: payment.id,
        returnAuthorizationId: row.returnAuthorizationId,
        orderId: locked.id,
        method: cash ? 'cash' : 'card',
        amount: row.amount,
        cashRounding,
        userId: user.id,
      });
      await this.transitions.recordRefund(tx, locked.id, user.id);
      return { refund: row, fresh: true };
    });
    if (fresh) {
      this.count(refund.provider, 'completed');
      this.logger.log(`Refund ${refund.id} (RF-${refund.number}) completed`);
    }
    return refund;
  }

  /**
   * An online payment goes back through its provider. Transaction 1 locks the
   * order, checks the limits and stores the refund `pending`; the provider is
   * called outside any transaction; the answer settles it.
   */
  private async createOnline(
    user: AuthenticatedUser,
    order: OrderRow,
    payment: PaymentRow,
    key: string,
    input: NewRefund,
  ): Promise<RefundRow> {
    const { currency } = await this.settings.get();
    const { refund, fresh } = await this.db.transaction(async (tx) => {
      const locked = await this.transitions.lockForRefund(tx, order.number);
      const replay = await this.replayOf(tx, key, locked, payment);
      if (replay) return { refund: replay, fresh: false };
      const current = await this.freshPayment(tx, payment.id);
      await this.validate(tx, locked, current, input);
      const provider = this.providers.get(current.provider);
      if (!provider?.refund) {
        conflict(
          REFUND_UNAVAILABLE,
          'The payment provider cannot refund this payment',
        );
      }
      const row = await this.insert(tx, user, locked, current, key, input, {
        state: 'pending',
        settledAt: null,
      });
      await this.stateChanges.record(tx, {
        orderId: locked.id,
        entityType: 'refund',
        entityId: row.id,
        field: 'state',
        previousState: null,
        nextState: 'pending',
        event: null,
        userId: user.id,
      });
      return { refund: row, fresh: true };
    });
    if (!fresh) return refund;

    // `refund` exists on the provider: transaction 1 checked it.
    const provider = this.providers.get(refund.provider)!;
    let answer;
    try {
      answer = await provider.refund!({
        refundId: refund.id,
        paymentId: payment.id,
        providerRef: payment.providerRef,
        amount: refund.amount,
        currency,
      });
    } catch (err) {
      throw this.unknownOutcome(refund, err);
    }
    try {
      return await this.settle(
        refund.id,
        answer.status === 'completed'
          ? { status: 'completed', providerRef: answer.providerRef }
          : { status: 'failed', reason: answer.reason },
        null,
      );
    } catch (err) {
      // The provider answered but the answer could not be stored: the refund
      // stays pending, like after no answer.
      throw this.unknownOutcome(refund, err);
    }
  }

  /**
   * Settles a `pending` refund by the answer of the provider (or by `resolve`):
   * `completed` or `failed`, once. Returns the stored refund.
   */
  async settle(
    refundId: string,
    outcome: RefundOutcome,
    actor: string | null,
  ): Promise<RefundRow> {
    const { refund, applied } = await this.db.transaction((tx) =>
      this.settleIn(tx, refundId, outcome, actor),
    );
    if (applied) this.count(refund.provider, refund.state as Metric);
    return refund;
  }

  /**
   * `settle` inside the caller's transaction. Locks the refund row `FOR
   * UPDATE`; a refund that is not `pending` is returned unchanged
   * (`applied: false`): a repeated or late answer cannot settle twice.
   * `completed` moves the order through `OrderTransitions.recordRefund`
   * (refund row, then order row).
   */
  async settleIn(
    tx: Transaction,
    refundId: string,
    outcome: RefundOutcome,
    actor: string | null,
    resolution?: { resolvedBy: string; note: string },
  ): Promise<{ refund: RefundRow; applied: boolean }> {
    const [current] = await tx
      .select()
      .from(refunds)
      .where(eq(refunds.id, refundId))
      .for('update');
    if (!current) throw new NotFoundException('Refund not found');
    if (current.state !== 'pending') return { refund: current, applied: false };
    const [settled] = await tx
      .update(refunds)
      .set({
        state: outcome.status,
        providerRef:
          outcome.status === 'completed'
            ? (outcome.providerRef ?? current.providerRef)
            : current.providerRef,
        failureReason:
          outcome.status === 'failed'
            ? outcome.reason.slice(0, MAX_TEXT)
            : null,
        settledAt: new Date(),
        resolvedBy: resolution?.resolvedBy ?? null,
        resolutionNote: resolution?.note ?? null,
      })
      .where(eq(refunds.id, refundId))
      .returning();
    await this.stateChanges.record(tx, {
      orderId: current.orderId,
      entityType: 'refund',
      entityId: current.id,
      field: 'state',
      previousState: 'pending',
      nextState: outcome.status,
      event: outcome.status,
      userId: actor,
    });
    if (outcome.status === 'completed') {
      await this.transitions.recordRefund(tx, current.orderId, actor);
      // Lock order: refund, order, online shift. Counter refunds never come
      // through here; the guard keeps them off the online register.
      if (current.provider !== COUNTER_PROVIDER) {
        await this.fiscal.recordOnlineReceipt(tx, {
          kind: 'return',
          orderId: current.orderId,
          paymentId: current.paymentId,
          refundId: current.id,
          returnAuthorizationId: current.returnAuthorizationId,
          amount: current.amount,
          paymentProvider: current.provider,
          paymentRef: settled!.providerRef,
          userId: actor,
        });
      }
    } else {
      // A failed refund no longer counts against its return (PAY-06). Lock
      // order: refund, then return; nothing locks them the other way round.
      if (current.returnAuthorizationId) {
        await this.returns.addRefunded(
          tx,
          current.returnAuthorizationId,
          -current.amount,
        );
      }
      // The reason comes from the provider or from the person who resolved it.
      this.logger.warn(`Refund ${current.id} failed: ${outcome.reason}`);
    }
    return { refund: settled!, applied: true };
  }

  /**
   * A person settles a `pending` refund after checking the provider's
   * merchant cabinet. `404`, `403`, `409 refund_not_pending` (settled
   * meanwhile, also by a second resolve).
   */
  async resolve(
    user: AuthenticatedUser,
    refundId: string,
    input: {
      outcome: 'completed' | 'failed';
      note: string;
      providerRef?: string;
    },
  ): Promise<RefundRow> {
    const found = await this.readRefund(this.db, refundId.toLowerCase());
    assertLocationAccess(user, found.locationId);
    const { refund, applied } = await this.db.transaction((tx) =>
      this.settleIn(
        tx,
        found.id,
        input.outcome === 'completed'
          ? { status: 'completed', providerRef: input.providerRef ?? null }
          : { status: 'failed', reason: input.note },
        user.id,
        { resolvedBy: user.id, note: input.note },
      ),
    );
    if (!applied) {
      conflict(REFUND_NOT_PENDING, `The refund is already ${refund.state}`);
    }
    this.count(refund.provider, refund.state as Metric);
    this.logger.log(
      `Refund ${refund.id} (RF-${refund.number}) resolved ${refund.state}`,
    );
    return refund;
  }

  /** One refund; `404`, `403` outside the user's stores. */
  async get(user: AuthenticatedUser, id: string): Promise<RefundView> {
    const refund = await this.readRefund(this.db, id.toLowerCase());
    assertLocationAccess(user, refund.locationId);
    return (await this.views([refund]))[0]!;
  }

  /** Newest first, limited to the stores the user works with. */
  async list(
    user: AuthenticatedUser,
    query: {
      limit: number;
      cursor?: string;
      state?: RefundState;
      locationId?: string;
      orderNumber?: string;
      returnId?: string;
    },
  ): Promise<RefundPage> {
    if (query.locationId) assertLocationAccess(user, query.locationId);
    const scope = user.locations;
    if (scope !== 'all' && !scope.length) {
      return { items: [], nextCursor: null };
    }
    let orderId: string | undefined;
    if (query.orderNumber) {
      try {
        orderId = (
          await this.transitions.findByNumber(this.db, query.orderNumber)
        ).id;
      } catch (err) {
        if (err instanceof NotFoundException) {
          return { items: [], nextCursor: null };
        }
        throw err;
      }
    }
    const rows = await this.db
      .select()
      .from(refunds)
      .where(
        and(
          query.state ? eq(refunds.state, query.state) : undefined,
          query.locationId
            ? eq(refunds.locationId, query.locationId)
            : undefined,
          orderId ? eq(refunds.orderId, orderId) : undefined,
          query.returnId
            ? eq(refunds.returnAuthorizationId, query.returnId.toLowerCase())
            : undefined,
          scope === 'all' ? undefined : inArray(refunds.locationId, [...scope]),
          query.cursor ? lt(refunds.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(refunds.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    return {
      items: await this.views(page.items),
      nextCursor: page.nextCursor,
    };
  }

  /** The refunds of an order, oldest first, and what is left to refund; `404`, `403`. */
  async listForOrder(
    user: AuthenticatedUser,
    orderNumber: string,
  ): Promise<OrderRefunds> {
    const order = await this.transitions.findByNumber(this.db, orderNumber);
    assertLocationAccess(user, order.locationId);
    const rows = await this.db
      .select()
      .from(refunds)
      .where(eq(refunds.orderId, order.id))
      .orderBy(refunds.id);
    return {
      refunds: await this.views(rows),
      payments: await this.summaryForOrder(order),
    };
  }

  /**
   * Every payment of the order with what was refunded, what is left and the
   * limit per reason (`refundLimit`; a refusal is `null`). One read
   * transaction, so the sums and the order row are consistent.
   */
  async summaryForOrder(order: OrderRow): Promise<RefundablePayment[]> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(payments.createdAt, payments.id);
      const fresh = await this.transitions.findByNumber(tx, order.number);
      const byReason = await this.refundedByReason(tx, order.id);
      const returnLeft = await this.returns.refundLeftOfOrder(tx, order.id);
      const byPayment = await this.refundedByPayment(tx, order.id);
      return rows.map((payment) => {
        const refunded = byPayment.get(payment.id) ?? 0n;
        const ctx: RefundContext = {
          order: fresh,
          payment: { state: payment.state, amount: payment.amount, refunded },
          refundedByReason: byReason,
          returnLeft,
        };
        const limits = Object.fromEntries(
          REFUND_REASONS.map((reason) => {
            const result = refundLimit(reason, ctx);
            return [reason, 'code' in result ? null : result.limit];
          }),
        ) as Record<RefundReason, bigint | null>;
        const left = payment.amount - refunded;
        return {
          payment,
          refunded,
          refundable: payment.state === 'completed' && left > 0n ? left : 0n,
          limits,
        };
      });
    });
  }

  // --- helpers ---

  /** The refund stored for `key`, when it is this order's and payment's; `409` otherwise. */
  private async replayOf(
    tx: Database | Transaction,
    key: string,
    order: OrderRow,
    payment: PaymentRow,
  ): Promise<RefundRow | null> {
    const [existing] = await tx
      .select()
      .from(refunds)
      .where(eq(refunds.idempotencyKey, key));
    if (!existing) return null;
    if (existing.orderId !== order.id || existing.paymentId !== payment.id) {
      conflict(
        IDEMPOTENCY_KEY_REUSED,
        'This idempotency key was used for another refund',
      );
    }
    return existing;
  }

  /**
   * Checks the request under the order's lock: the return, the note, the
   * payment kind and the limits (`checkRefund`).
   */
  private async validate(
    tx: Transaction,
    order: OrderRow,
    payment: PaymentRow,
    input: NewRefund,
  ): Promise<void> {
    if (input.amount <= 0n) {
      throw new BadRequestException('A refund amount must be positive');
    }
    if (input.reason === 'compensation' && !input.note) {
      throw new BadRequestException(
        'A note is required for the reason "compensation"',
      );
    }
    let returnLeft = 0n;
    if (input.reason === 'return') {
      if (!input.returnId) {
        throw new BadRequestException('A return is required for this reason');
      }
      const ret = await this.returns.findForRefund(tx, input.returnId);
      if (!ret || ret.orderId !== order.id) {
        throw new BadRequestException('Unknown return of this order');
      }
      if (ret.state !== 'received') {
        conflict(
          RETURN_NOT_RECEIVED,
          `The return is ${ret.state}: refund goods that came back`,
        );
      }
      // The bound is the chosen return's own value (PAY-06): its shares add
      // up to the order's returned value, so nothing is lost per order.
      returnLeft = ret.left;
    } else if (input.returnId) {
      throw new BadRequestException(
        'A return goes only with the reason "return"',
      );
    }
    const counter = payment.provider === COUNTER_PROVIDER;
    if (!counter && payment.method !== 'online_card') {
      conflict(PAYMENT_NOT_REFUNDABLE, 'This payment cannot be refunded');
    }
    const refused = checkRefund(input.reason, input.amount, {
      order,
      payment: {
        state: payment.state,
        amount: payment.amount,
        refunded:
          (await this.refundedByPayment(tx, order.id)).get(payment.id) ?? 0n,
      },
      refundedByReason: await this.refundedByReason(tx, order.id),
      returnLeft,
    });
    if (refused) {
      conflict(
        refused.code,
        refused.message,
        refused.code === 'refund_limit_exceeded'
          ? { refundable: refused.refundable.toString() }
          : {},
      );
    }
  }

  private async insert(
    tx: Transaction,
    user: AuthenticatedUser,
    order: OrderRow,
    payment: PaymentRow,
    key: string,
    input: NewRefund,
    settlement: {
      state: 'pending' | 'completed';
      settledAt: Date | null;
      /** Signed cash rounding of a counter cash refund (POS-07); default 0. */
      cashRounding?: bigint;
    },
  ): Promise<RefundRow> {
    try {
      const [row] = await tx
        .insert(refunds)
        .values({
          orderId: order.id,
          locationId: order.locationId,
          paymentId: payment.id,
          returnAuthorizationId: input.returnId ?? null,
          amount: input.amount,
          cashRounding: settlement.cashRounding ?? 0n,
          reason: input.reason,
          note: input.note ?? null,
          state: settlement.state,
          provider: payment.provider,
          idempotencyKey: key,
          createdBy: user.id,
          settledAt: settlement.settledAt,
        })
        .returning();
      // A pending or completed refund counts against its return (PAY-06).
      if (row!.returnAuthorizationId) {
        await this.returns.addRefunded(
          tx,
          row!.returnAuthorizationId,
          row!.amount,
        );
      }
      return row!;
    } catch (error) {
      // The same key at another order, committed while this waited.
      if (isUniqueViolation(error)) {
        return conflict(
          IDEMPOTENCY_KEY_REUSED,
          'This idempotency key was used for another refund',
        );
      }
      throw error;
    }
  }

  /** Σ `pending` + `completed` refunds of the order's payments, per payment. */
  private async refundedByPayment(
    tx: Transaction,
    orderId: string,
  ): Promise<Map<string, bigint>> {
    const rows = await tx
      .select({
        paymentId: refunds.paymentId,
        total: sql<string>`sum(${refunds.amount})::text`,
      })
      .from(refunds)
      .where(
        and(
          eq(refunds.orderId, orderId),
          inArray(refunds.state, ['pending', 'completed']),
        ),
      )
      .groupBy(refunds.paymentId);
    return new Map(rows.map((r) => [r.paymentId, BigInt(r.total)]));
  }

  /** Σ `pending` + `completed` refunds of the order, per reason. */
  private async refundedByReason(
    tx: Transaction,
    orderId: string,
  ): Promise<Record<RefundReason, bigint>> {
    const rows = await tx
      .select({
        reason: refunds.reason,
        total: sql<string>`sum(${refunds.amount})::text`,
      })
      .from(refunds)
      .where(
        and(
          eq(refunds.orderId, orderId),
          inArray(refunds.state, ['pending', 'completed']),
        ),
      )
      .groupBy(refunds.reason);
    const sums: Record<RefundReason, bigint> = {
      return: 0n,
      order_cancelled: 0n,
      overpayment: 0n,
      compensation: 0n,
    };
    for (const r of rows) sums[r.reason] = BigInt(r.total);
    return sums;
  }

  private async readPayment(
    db: Database | Transaction,
    id: string,
  ): Promise<PaymentRow | undefined> {
    const [payment] = await db
      .select()
      .from(payments)
      .where(eq(payments.id, id));
    return payment;
  }

  /** The payment read again under the order's lock. */
  private async freshPayment(tx: Transaction, id: string): Promise<PaymentRow> {
    const payment = await this.readPayment(tx, id);
    if (!payment) throw new BadRequestException('Unknown payment');
    return payment;
  }

  private async readRefund(
    db: Database | Transaction,
    id: string,
  ): Promise<RefundRow> {
    const [refund] = await db.select().from(refunds).where(eq(refunds.id, id));
    if (!refund) throw new NotFoundException('Refund not found');
    return refund;
  }

  /** The `502` of a provider that gave no usable answer; the refund stays `pending`. */
  private unknownOutcome(refund: RefundRow, err: unknown): BadGatewayException {
    this.logger.error(
      `Refund ${refund.id} at ${refund.provider}: outcome unknown, left pending: ${err instanceof Error ? err.message : String(err)}`,
    );
    this.count(refund.provider, 'unknown');
    return new BadGatewayException({
      statusCode: 502,
      error: 'Bad Gateway',
      code: REFUND_OUTCOME_UNKNOWN,
      message:
        'The payment provider did not answer: the refund is pending, check it with the provider and resolve it',
      refundId: refund.id,
    });
  }

  private count(provider: string, outcome: Metric): void {
    this.outcomes.inc({ provider, outcome });
  }

  /** Refunds with staff names, order numbers and return numbers. */
  private async views(rows: RefundRow[]): Promise<RefundView[]> {
    if (!rows.length) return [];
    const [names, numbers, returnNumbers, methods] = await Promise.all([
      this.users.namesByIds([
        ...new Set(
          rows.flatMap((r) =>
            [r.createdBy, r.resolvedBy].filter((id): id is string => !!id),
          ),
        ),
      ]),
      this.orders.numbersByIds([...new Set(rows.map((r) => r.orderId))]),
      this.returns.numbersByIds([
        ...new Set(
          rows
            .map((r) => r.returnAuthorizationId)
            .filter((id): id is string => id !== null),
        ),
      ]),
      this.db
        .select({ id: payments.id, method: payments.method })
        .from(payments)
        .where(
          inArray(payments.id, [...new Set(rows.map((r) => r.paymentId))]),
        ),
    ]);
    const methodOf = new Map(methods.map((m) => [m.id, m.method]));
    const ref = (id: string): StaffRef => ({
      id,
      name: names.get(id) ?? 'Unknown',
    });
    return rows.map((refund) => ({
      refund,
      orderNumber: numbers.get(refund.orderId) ?? '',
      paymentMethod: methodOf.get(refund.paymentId)!,
      returnNumber: refund.returnAuthorizationId
        ? (returnNumbers.get(refund.returnAuthorizationId) ?? null)
        : null,
      createdBy: ref(refund.createdBy),
      resolvedBy: refund.resolvedBy ? ref(refund.resolvedBy) : null,
    }));
  }
}
