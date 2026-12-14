import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { assertLocationAccess } from '../identity/location-scope.js';
import { UsersService } from '../identity/users.service.js';
import { StockLedger } from '../inventory/stock-ledger.service.js';
import { StockReservations } from '../inventory/stock-reservations.service.js';
import { LocationsService } from '../locations/locations.service.js';
import { toPage } from '../openapi/pagination.contract.js';
import { StateChanges } from '../state-changes/state-changes.service.js';
import { OrderTransitions } from './order-transitions.service.js';
import {
  type OrderRow,
  orderAdjustments,
  orderItems,
  orders,
  type ReturnAuthorizationRow,
  type ReturnAuthorizationState,
  returnAuthorizations,
  type ReturnItemRow,
  returnItems,
  type ReturnReason,
} from './orders.schema.js';
import {
  findReturnProblems,
  isFullyReturned,
  planReturnMovements,
  type ReturnDecision,
  type ReturnItemInput,
  type ReturnOrderLine,
} from './return-plan.js';
import { REFUNDABLE_PAYMENT_STATES, refundDueOf } from './return-refund-due.js';
import { nextReturnState } from './return-state-machine.js';
import { returnedValue } from './returned-value.js';

/** Code of the `409` for an order that has not been sold yet (or is closed). */
export const ORDER_NOT_RETURNABLE = 'order_not_returnable';
/** Code of the `409` for items that ask for more than is still open. */
export const RETURN_QTY_EXCEEDED = 'return_qty_exceeded';
/** Code of the `400` for a restock of a line that cannot go back on the shelf. */
export const NOT_RESTOCKABLE = 'not_restockable';
/**
 * Code of the `409` for lines whose sale left no consumed reservation: a data
 * inconsistency, refused at create instead of failing at receive.
 */
export const NO_SALE_RECORD = 'no_sale_record';

/** Order states a return can be made for: the sale is posted. */
const RETURNABLE_ORDER_STATES: ReadonlySet<OrderRow['state']> = new Set([
  'in_delivery',
  'completed',
]);

export interface NewReturn {
  orderNumber: string;
  reason: ReturnReason;
  note?: string;
  items: ReturnItemInput[];
}

export interface ReturnChanges {
  reason?: ReturnReason;
  note?: string | null;
  items?: ReturnItemInput[];
}

export interface ReturnItemView extends ReturnItemRow {
  kind: 'variant' | 'custom_bouquet';
  productName: string;
  sku: string | null;
}

export interface ReturnView {
  ret: ReturnAuthorizationRow;
  orderNumber: string;
  /** What is still due to the customer for this return (PAY-06). */
  refundDue: bigint;
  /** Name of the user who closed it without a refund, or null (PAY-06). */
  refundWaivedByName: string | null;
  items: ReturnItemView[];
}

export interface ReturnSummaryView {
  ret: ReturnAuthorizationRow;
  orderNumber: string;
  /** What is still due to the customer for this return (PAY-06). */
  refundDue: bigint;
  /** Name of the user who closed it without a refund, or null (PAY-06). */
  refundWaivedByName: string | null;
  itemCount: number;
}

/** Code of the `409` for waiving the refund of a return that is not received. */
export const RETURN_NOT_RECEIVED = 'return_not_received';
/** Code of the `409` for waiving a return with nothing left to refund. */
export const NOTHING_TO_REFUND = 'nothing_to_refund';

/**
 * Returns (ORD-04): a return authorization is recorded, then received once;
 * receiving posts the stock movements and may return the order.
 *
 * Lock order, always: the order row, then the return row, then stock (inside
 * the ledger), then `OrderTransitions` (which re-locks the same order row).
 * A return row is never locked before its order row, so the quantity checks
 * of every return of one order serialize on the order. Only `cancel` takes
 * the return row alone: it touches neither the order nor the stock.
 * This service is the only writer of `return_authorizations.state`.
 */
@Injectable()
export class ReturnsService {
  private readonly logger = new Logger(ReturnsService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly reservations: StockReservations,
    private readonly ledger: StockLedger,
    private readonly locations: LocationsService,
    private readonly stateChanges: StateChanges,
    private readonly transitions: OrderTransitions,
    private readonly users: UsersService,
  ) {}

  async list(
    user: AuthenticatedUser,
    query: {
      limit: number;
      cursor?: string;
      state?: ReturnAuthorizationState;
      locationId?: string;
      orderNumber?: string;
      /** Only received returns awaiting a refund (PAY-06). */
      refundDue?: boolean;
    },
  ): Promise<{ items: ReturnSummaryView[]; nextCursor: string | null }> {
    if (query.locationId) assertLocationAccess(user, query.locationId);
    const scope = user.locations;
    if (scope !== 'all' && !scope.length) {
      return { items: [], nextCursor: null };
    }
    let orderId: string | undefined;
    if (query.orderNumber) {
      const [order] = await this.db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.number, query.orderNumber));
      if (!order) return { items: [], nextCursor: null };
      orderId = order.id;
    }
    const joined = await this.db
      .select({
        id: returnAuthorizations.id,
        ret: returnAuthorizations,
        orderNumber: orders.number,
        paymentState: orders.paymentState,
        paymentTotal: orders.paymentTotal,
        refundTotal: orders.refundTotal,
      })
      .from(returnAuthorizations)
      .innerJoin(orders, eq(orders.id, returnAuthorizations.orderId))
      .where(
        and(
          query.state ? eq(returnAuthorizations.state, query.state) : undefined,
          // The predicate of the partial index (state, waived, value) first,
          // then what the order still holds.
          query.refundDue
            ? and(
                eq(returnAuthorizations.state, 'received'),
                isNull(returnAuthorizations.refundWaivedAt),
                gt(
                  returnAuthorizations.refundValue,
                  returnAuthorizations.refunded,
                ),
                inArray(orders.paymentState, [...REFUNDABLE_PAYMENT_STATES]),
                gt(orders.paymentTotal, orders.refundTotal),
              )
            : undefined,
          query.locationId
            ? eq(returnAuthorizations.locationId, query.locationId)
            : undefined,
          orderId ? eq(returnAuthorizations.orderId, orderId) : undefined,
          scope === 'all'
            ? undefined
            : inArray(returnAuthorizations.locationId, [...scope]),
          query.cursor ? lt(returnAuthorizations.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(returnAuthorizations.id))
      .limit(query.limit + 1);
    const page = toPage(joined, query.limit);
    const ids = page.items.map((r) => r.ret.id);
    const counts = ids.length
      ? await this.db
          .select({
            returnId: returnItems.returnAuthorizationId,
            count: sql<number>`count(*)::int`,
          })
          .from(returnItems)
          .where(inArray(returnItems.returnAuthorizationId, ids))
          .groupBy(returnItems.returnAuthorizationId)
      : [];
    const countOf = new Map(counts.map((c) => [c.returnId, c.count]));
    const names = await this.users.namesByIds([
      ...new Set(
        page.items
          .map((r) => r.ret.refundWaivedBy)
          .filter((id): id is string => id !== null),
      ),
    ]);
    return {
      items: page.items.map((row) => ({
        ret: row.ret,
        orderNumber: row.orderNumber,
        itemCount: countOf.get(row.ret.id) ?? 0,
        refundWaivedByName: row.ret.refundWaivedBy
          ? (names.get(row.ret.refundWaivedBy) ?? null)
          : null,
        refundDue: refundDueOf({
          ...row.ret,
          orderPaymentState: row.paymentState,
          orderPaymentTotal: row.paymentTotal,
          orderRefundTotal: row.refundTotal,
        }),
      })),
      nextCursor: page.nextCursor,
    };
  }

  async get(user: AuthenticatedUser, id: string): Promise<ReturnView> {
    const [ret] = await this.db
      .select()
      .from(returnAuthorizations)
      .where(eq(returnAuthorizations.id, id));
    if (!ret) throw new NotFoundException('Return not found');
    assertLocationAccess(user, ret.locationId);
    return this.view(this.db, ret);
  }

  async create(user: AuthenticatedUser, input: NewReturn): Promise<ReturnView> {
    const items = normalise(input.items);
    const ret = await this.db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(eq(orders.number, input.orderNumber))
        .for('update');
      if (!order) throw new BadRequestException('Unknown order');
      assertLocationAccess(user, order.locationId);
      assertReturnable(order);
      await this.locations.assertActive([order.locationId], tx);
      assertNoteForOther(input.reason, input.note);
      await this.validate(tx, order, items);
      const [row] = await tx
        .insert(returnAuthorizations)
        .values({
          orderId: order.id,
          locationId: order.locationId,
          reason: input.reason,
          note: input.note ?? null,
          createdBy: user.id,
        })
        .returning();
      await insertItems(tx, row!.id, items);
      await this.stateChanges.record(tx, {
        orderId: order.id,
        entityType: 'return',
        entityId: row!.id,
        field: 'state',
        previousState: null,
        nextState: 'authorized',
        event: null,
        userId: user.id,
      });
      return row!;
    });
    this.logger.log(`Return ${ret.id} (RA-${ret.number}) authorized`);
    return this.view(this.db, ret);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    changes: ReturnChanges,
  ): Promise<ReturnView> {
    const ret = await this.db.transaction(async (tx) => {
      const { order, ret: current } = await this.lockBoth(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.state !== 'authorized') {
        throw new ConflictException(
          `Return is ${current.state}, only an authorized return can be changed`,
        );
      }
      assertReturnable(order);
      const next = {
        reason: changes.reason ?? current.reason,
        note: changes.note === undefined ? current.note : changes.note,
      };
      const items = changes.items
        ? normalise(changes.items)
        : await loadItems(tx, id);
      await this.locations.assertActive([order.locationId], tx);
      assertNoteForOther(next.reason, next.note);
      await this.validate(tx, order, items, id);
      if (changes.items) {
        await tx
          .delete(returnItems)
          .where(eq(returnItems.returnAuthorizationId, id));
        await insertItems(tx, id, items);
      }
      const [row] = await tx
        .update(returnAuthorizations)
        .set({ reason: next.reason, note: next.note, updatedAt: new Date() })
        .where(eq(returnAuthorizations.id, id))
        .returning();
      return row!;
    });
    this.logger.log(`Return ${id} (RA-${ret.number}) changed`);
    return this.view(this.db, ret);
  }

  /**
   * Receives an authorized return: the goods are back. Posts the stock
   * movements, fixes the costs and returns the order when every piece is
   * back. Idempotent: a received return is returned as it is.
   */
  async receive(user: AuthenticatedUser, id: string): Promise<ReturnView> {
    const { ret, received } = await this.db.transaction(async (tx) => {
      const { order, ret: current } = await this.lockBoth(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.state === 'received') {
        return { ret: current, received: false };
      }
      const to = nextReturnState(current.state, 'receive');
      if (!to) {
        throw new ConflictException(`Return is ${current.state}`);
      }
      assertReturnable(order);
      await this.locations.assertActive([order.locationId], tx);
      const items = await loadItems(tx, id);
      // Another return may have been received since this one was authorized.
      const { lines, basis } = await this.validate(tx, order, items, id);
      const plan = planReturnMovements(
        order.locationId,
        lines,
        basis,
        items,
        current.reason,
      );
      if (plan.movements.length) {
        await this.ledger.applyMovements(
          tx,
          { type: 'return', id },
          user.id,
          plan.movements,
        );
      }
      let total = 0n;
      for (const item of items) {
        const cost = plan.costs.get(item.id) ?? null;
        if (cost !== null) total += cost;
        await tx
          .update(returnItems)
          .set({ cost })
          .where(eq(returnItems.id, item.id));
      }
      // This return's share of the order's returned value (PAY-06): the
      // growth of the value it causes, so the shares add up exactly.
      const refundValue =
        (await this.returnedValue(tx, order.id, id)) -
        (await this.returnedValue(tx, order.id));
      const now = new Date();
      const [row] = await tx
        .update(returnAuthorizations)
        .set({
          state: to,
          receivedAt: now,
          receivedBy: user.id,
          totalCost: total,
          refundValue,
          updatedAt: now,
        })
        .where(eq(returnAuthorizations.id, id))
        .returning();
      await this.stateChanges.record(tx, {
        orderId: order.id,
        entityType: 'return',
        entityId: id,
        field: 'state',
        previousState: current.state,
        nextState: to,
        event: 'receive',
        userId: user.id,
      });
      const back = await tx
        .select({
          orderItemId: returnItems.orderItemId,
          qty: returnItems.qty,
          decision: returnItems.decision,
        })
        .from(returnItems)
        .innerJoin(
          returnAuthorizations,
          eq(returnAuthorizations.id, returnItems.returnAuthorizationId),
        )
        .where(
          and(
            eq(returnAuthorizations.orderId, order.id),
            eq(returnAuthorizations.state, 'received'),
          ),
        );
      if (isFullyReturned(lines, back)) {
        await this.transitions.changeState(tx, order.id, 'return', user.id);
      }
      return { ret: row!, received: true };
    });
    if (received) {
      this.logger.log(`Return ${id} (RA-${ret.number}) received`);
    }
    return this.view(this.db, ret);
  }

  /**
   * Closes a received return in the refund queue without a refund (PAY-06).
   * Only takes it off the queue: a later refund is still allowed. Idempotent:
   * a waived return is returned as it is (the first note stays). No state
   * change is recorded (the waive is not a state) and no event is emitted.
   */
  async waiveRefund(
    user: AuthenticatedUser,
    id: string,
    note: string,
  ): Promise<ReturnView> {
    const { ret, waived } = await this.db.transaction(async (tx) => {
      const { order, ret: current } = await this.lockBoth(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.refundWaivedAt) return { ret: current, waived: false };
      if (current.state !== 'received') {
        throw conflictWithCode(
          RETURN_NOT_RECEIVED,
          `Return is ${current.state}, only a received return can be closed without a refund`,
        );
      }
      // The same rule as the queue: nothing left of the return, or an order
      // that no longer holds the customer's money, leaves nothing to waive.
      const due = refundDueOf({
        ...current,
        orderPaymentState: order.paymentState,
        orderPaymentTotal: order.paymentTotal,
        orderRefundTotal: order.refundTotal,
      });
      if (due === 0n) {
        throw conflictWithCode(
          NOTHING_TO_REFUND,
          'Nothing is due for this return',
        );
      }
      const now = new Date();
      const [row] = await tx
        .update(returnAuthorizations)
        .set({
          refundWaivedAt: now,
          refundWaivedBy: user.id,
          refundWaiveNote: note,
          updatedAt: now,
        })
        .where(eq(returnAuthorizations.id, id))
        .returning();
      return { ret: row!, waived: true };
    });
    if (waived) {
      this.logger.log(
        `Return ${id} (RA-${ret.number}) closed without a refund`,
      );
    }
    return this.view(this.db, ret);
  }

  /**
   * Cancels an authorized return; cancelling a cancelled return is a no-op,
   * a received one is `409`. Locks only the return row (no order, no stock).
   */
  async cancel(user: AuthenticatedUser, id: string): Promise<ReturnView> {
    const { ret, cancelled } = await this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(returnAuthorizations)
        .where(eq(returnAuthorizations.id, id))
        .for('update');
      if (!current) throw new NotFoundException('Return not found');
      assertLocationAccess(user, current.locationId);
      if (current.state === 'cancelled') {
        return { ret: current, cancelled: false };
      }
      const to = nextReturnState(current.state, 'cancel');
      if (!to) {
        throw new ConflictException('A received return cannot be cancelled');
      }
      const now = new Date();
      const [row] = await tx
        .update(returnAuthorizations)
        .set({ state: to, cancelledAt: now, updatedAt: now })
        .where(eq(returnAuthorizations.id, id))
        .returning();
      await this.stateChanges.record(tx, {
        orderId: current.orderId,
        entityType: 'return',
        entityId: id,
        field: 'state',
        previousState: current.state,
        nextState: to,
        event: 'cancel',
        userId: user.id,
      });
      return { ret: row!, cancelled: true };
    });
    if (cancelled) {
      this.logger.log(`Return ${id} (RA-${ret.number}) cancelled`);
    }
    return this.view(this.db, ret);
  }

  /**
   * What the customer paid for the goods of every received return of the
   * order (PAY-03), plus the return `including` when given (the one being
   * received, PAY-06). Runs in the caller's transaction, under the order's
   * row lock. Counts the pieces of all decisions (`not_returned` too) and
   * shares the order-level adjustments; see `returnedValue`.
   */
  async returnedValue(
    tx: Transaction,
    orderId: string,
    including?: string,
  ): Promise<bigint> {
    const lines = await tx
      .select({
        id: orderItems.id,
        qty: orderItems.qty,
        total: orderItems.total,
      })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .orderBy(asc(orderItems.id));
    const [shared] = await tx
      .select({
        total: sql<string>`coalesce(sum(${orderAdjustments.amount}), 0)::text`,
      })
      .from(orderAdjustments)
      .where(
        and(
          eq(orderAdjustments.orderId, orderId),
          isNull(orderAdjustments.orderItemId),
          isNull(orderAdjustments.shipmentId),
        ),
      );
    const back = await tx
      .select({
        orderItemId: returnItems.orderItemId,
        qty: sql<number>`sum(${returnItems.qty})::int`,
      })
      .from(returnItems)
      .innerJoin(
        returnAuthorizations,
        eq(returnAuthorizations.id, returnItems.returnAuthorizationId),
      )
      .where(
        and(
          eq(returnAuthorizations.orderId, orderId),
          including
            ? or(
                eq(returnAuthorizations.state, 'received'),
                eq(returnAuthorizations.id, including),
              )
            : eq(returnAuthorizations.state, 'received'),
        ),
      )
      .groupBy(returnItems.orderItemId);
    return returnedValue(
      lines,
      BigInt(shared!.total),
      new Map(back.map((r) => [r.orderItemId, r.qty])),
    );
  }

  /** Return numbers (`RA-<n>`'s `n`) by return id, for refund views (PAY-03). */
  async numbersByIds(ids: readonly string[]): Promise<Map<string, number>> {
    if (!ids.length) return new Map();
    const rows = await this.db
      .select({
        id: returnAuthorizations.id,
        number: returnAuthorizations.number,
      })
      .from(returnAuthorizations)
      .where(inArray(returnAuthorizations.id, [...ids]));
    return new Map(rows.map((r) => [r.id, r.number]));
  }

  /**
   * The return a refund names (PAY-03), read in the caller's transaction
   * under the order's row lock: `null` when it does not exist. The caller
   * checks the order and the state. `left` is what may still be refunded for
   * its goods (PAY-06): `refund_value - refunded`.
   */
  async findForRefund(
    tx: Transaction,
    returnId: string,
  ): Promise<{
    id: string;
    number: number;
    orderId: string;
    state: ReturnAuthorizationState;
    left: bigint;
  } | null> {
    const [ret] = await tx
      .select({
        id: returnAuthorizations.id,
        number: returnAuthorizations.number,
        orderId: returnAuthorizations.orderId,
        state: returnAuthorizations.state,
        refundValue: returnAuthorizations.refundValue,
        refunded: returnAuthorizations.refunded,
      })
      .from(returnAuthorizations)
      .where(eq(returnAuthorizations.id, returnId));
    if (!ret) return null;
    const { refundValue, refunded, ...rest } = ret;
    return { ...rest, left: refundValue - refunded };
  }

  /**
   * Σ over the order's received returns of what is left to refund for their
   * goods (PAY-06), never below 0 per return: the order-wide `return` limit
   * of a refund summary. Runs in the caller's transaction.
   */
  async refundLeftOfOrder(tx: Transaction, orderId: string): Promise<bigint> {
    const [row] = await tx
      .select({
        left: sql<string>`coalesce(sum(greatest(${returnAuthorizations.refundValue} - ${returnAuthorizations.refunded}, 0)), 0)::text`,
      })
      .from(returnAuthorizations)
      .where(
        and(
          eq(returnAuthorizations.orderId, orderId),
          eq(returnAuthorizations.state, 'received'),
        ),
      );
    return BigInt(row!.left);
  }

  /**
   * Moves the refunded sum of a return by `delta` (PAY-06): `+amount` when a
   * `return` refund is created `pending` or `completed`, `-amount` when a
   * `pending` one fails. Only `RefundsService` calls it, in the transaction
   * of that change. An increment, not a recount: a concurrent refund that is
   * not committed yet cannot be lost.
   */
  async addRefunded(
    tx: Transaction,
    returnId: string,
    delta: bigint,
  ): Promise<void> {
    if (delta === 0n) return;
    const updated = await tx
      .update(returnAuthorizations)
      .set({
        refunded: sql`${returnAuthorizations.refunded} + ${delta.toString()}::bigint`,
        updatedAt: new Date(),
      })
      .where(eq(returnAuthorizations.id, returnId))
      .returning({ id: returnAuthorizations.id });
    if (!updated.length) throw new Error(`Return ${returnId} not found`);
  }

  /**
   * Locks the order row, then the return row (the lock order of this
   * service). The return is read once without a lock to find its order;
   * `404` when it does not exist.
   */
  private async lockBoth(
    tx: Transaction,
    id: string,
  ): Promise<{ order: OrderRow; ret: ReturnAuthorizationRow }> {
    const [first] = await tx
      .select({ orderId: returnAuthorizations.orderId })
      .from(returnAuthorizations)
      .where(eq(returnAuthorizations.id, id));
    if (!first) throw new NotFoundException('Return not found');
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, first.orderId))
      .for('update');
    const [ret] = await tx
      .select()
      .from(returnAuthorizations)
      .where(eq(returnAuthorizations.id, id))
      .for('update');
    if (!order || !ret) throw new NotFoundException('Return not found');
    return { order, ret };
  }

  /**
   * Checks `items` against the order's lines, the sale basis and the pieces
   * the order's other open returns already took (under the order lock):
   * `400` for unknown lines and lines that cannot be restocked, `409`
   * `return_qty_exceeded` for too many pieces. `returnId` is the return being
   * validated, excluded from `taken`. Returns the lines and the basis for the
   * movement plan.
   */
  private async validate(
    tx: Transaction,
    order: OrderRow,
    items: readonly ReturnItemInput[],
    returnId?: string,
  ) {
    const lines: ReturnOrderLine[] = await tx
      .select({
        id: orderItems.id,
        qty: orderItems.qty,
        kind: orderItems.kind,
        variantId: orderItems.variantId,
      })
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id))
      .orderBy(asc(orderItems.id));
    const basis = await this.reservations.saleBasis(tx, {
      type: 'order',
      id: order.id,
    });
    const taken = await tx
      .select({ orderItemId: returnItems.orderItemId, qty: returnItems.qty })
      .from(returnItems)
      .innerJoin(
        returnAuthorizations,
        eq(returnAuthorizations.id, returnItems.returnAuthorizationId),
      )
      .where(
        and(
          eq(returnAuthorizations.orderId, order.id),
          inArray(returnAuthorizations.state, ['authorized', 'received']),
          returnId ? ne(returnAuthorizations.id, returnId) : undefined,
        ),
      );
    const problems = findReturnProblems(lines, basis, taken, items);
    if (problems.unknownLines.length) {
      throw new BadRequestException(
        `Not lines of the order: ${problems.unknownLines.join(', ')}`,
      );
    }
    if (problems.notRestockable.length) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        code: NOT_RESTOCKABLE,
        message:
          'Only a stocked line can be restocked, not a kit or a custom bouquet',
        orderItemIds: problems.notRestockable,
      });
    }
    if (problems.withoutSaleBasis.length) {
      this.logger.error(
        `Order ${order.id}: no sale record for lines ${problems.withoutSaleBasis.join(', ')}`,
      );
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: NO_SALE_RECORD,
        message: 'The sale of these lines left no stock record to return to',
        orderItemIds: problems.withoutSaleBasis,
      });
    }
    if (problems.exceeded.length) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: RETURN_QTY_EXCEEDED,
        message: 'More pieces than are still open for a return',
        items: problems.exceeded,
      });
    }
    return { lines, basis };
  }

  private async view(
    db: Database | Transaction,
    ret: ReturnAuthorizationRow,
  ): Promise<ReturnView> {
    const [order] = await db
      .select({
        number: orders.number,
        paymentState: orders.paymentState,
        paymentTotal: orders.paymentTotal,
        refundTotal: orders.refundTotal,
      })
      .from(orders)
      .where(eq(orders.id, ret.orderId));
    const rows = await db
      .select({
        item: returnItems,
        kind: orderItems.kind,
        productName: orderItems.productName,
        sku: orderItems.sku,
      })
      .from(returnItems)
      .innerJoin(orderItems, eq(orderItems.id, returnItems.orderItemId))
      .where(eq(returnItems.returnAuthorizationId, ret.id))
      .orderBy(asc(returnItems.position));
    const waivedBy = ret.refundWaivedBy
      ? ((await this.users.namesByIds([ret.refundWaivedBy])).get(
          ret.refundWaivedBy,
        ) ?? null)
      : null;
    return {
      ret,
      orderNumber: order?.number ?? '',
      refundWaivedByName: waivedBy,
      refundDue: order
        ? refundDueOf({
            ...ret,
            orderPaymentState: order.paymentState,
            orderPaymentTotal: order.paymentTotal,
            orderRefundTotal: order.refundTotal,
          })
        : 0n,
      items: rows.map((r) => ({
        ...r.item,
        kind: r.kind,
        productName: r.productName,
        sku: r.sku,
      })),
    };
  }
}

/** Ids from clients may be upper case; Postgres returns lower case. */
function normalise(items: readonly ReturnItemInput[]): ReturnItemInput[] {
  return items.map((i) => ({ ...i, orderItemId: i.orderItemId.toLowerCase() }));
}

/** Only an order whose sale is posted can have goods coming back: `409`. */
function assertReturnable(order: OrderRow): void {
  if (!RETURNABLE_ORDER_STATES.has(order.state)) {
    throw new ConflictException({
      statusCode: 409,
      error: 'Conflict',
      code: ORDER_NOT_RETURNABLE,
      message: `Cannot return an order that is ${order.state}`,
    });
  }
}

function conflictWithCode(code: string, message: string): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code,
    message,
  });
}

/** Reason `other` needs an explanation: the note, `400`. */
function assertNoteForOther(
  reason: ReturnReason,
  note: string | null | undefined,
): void {
  if (reason === 'other' && !note?.trim()) {
    throw new BadRequestException('A note is required for the reason "other"');
  }
}

function loadItems(
  db: Database | Transaction,
  returnId: string,
): Promise<ReturnItemRow[]> {
  return db
    .select()
    .from(returnItems)
    .where(eq(returnItems.returnAuthorizationId, returnId))
    .orderBy(asc(returnItems.position));
}

async function insertItems(
  tx: Transaction,
  returnId: string,
  items: readonly {
    orderItemId: string;
    qty: number;
    decision: ReturnDecision;
  }[],
): Promise<void> {
  await tx.insert(returnItems).values(
    items.map((item, position) => ({
      returnAuthorizationId: returnId,
      position,
      orderItemId: item.orderItemId,
      qty: item.qty,
      decision: item.decision,
    })),
  );
}
