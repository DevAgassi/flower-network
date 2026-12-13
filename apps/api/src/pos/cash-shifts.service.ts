import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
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
import { FiscalDocuments } from '../fiscal/fiscal-documents.service.js';
import { allocateReceiptLines } from '../fiscal/receipt-lines.js';
import { LocationsService } from '../locations/locations.service.js';
import { toPage } from '../openapi/pagination.contract.js';
import { OrderReceiptLines } from '../orders/order-receipt-lines.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { CASH_ROUNDS_TO_ZERO } from '../payments/refunds.service.js';
import {
  CounterRefundDrawer,
  type LockedShift,
} from '../payments/counter-refund-drawer.js';
import { MoneySourceRegistry } from '../settings/money-source.registry.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  cashDifference,
  emptyTotals,
  expectedCash,
  type ShiftTotals,
} from './cash-summary.js';
import {
  type CashOperationKind,
  type CashOperationMethod,
  type CashOperationRow,
  cashOperations,
  type CashShiftRow,
  cashShifts,
} from './pos.schema.js';

/** Codes of the `409`s of the cash shifts. */
export const SHIFT_NOT_OPEN = 'shift_not_open';
export const SHIFT_ALREADY_OPEN = 'shift_already_open';
export const SHIFT_CLOSED = 'shift_closed';
export const INSUFFICIENT_CASH = 'insufficient_cash';
export { CASH_ROUNDS_TO_ZERO };
export const CASH_ROUNDING_UNSUPPORTED = 'cash_rounding_unsupported';

const UNKNOWN_NAME = 'Unknown';

export interface StaffRef {
  id: string;
  name: string;
}

export interface ShiftSummaryView extends ShiftTotals {
  expectedCash: bigint;
  /** Null while the shift is open. */
  difference: bigint | null;
}

export interface ShiftView {
  shift: CashShiftRow;
  openedBy: StaffRef;
  closedBy: StaffRef | null;
  summary: ShiftSummaryView;
}

export interface CurrentShiftView {
  current: ShiftView | null;
  lastClosed: { closedAt: Date; countedCash: bigint } | null;
}

export interface OperationView {
  operation: CashOperationRow;
  orderNumber: string | null;
  user: StaffRef;
}

export interface ShiftPage {
  items: ShiftView[];
  nextCursor: string | null;
}

export interface OperationPage {
  items: OperationView[];
  nextCursor: string | null;
}

export interface NewCashOperation {
  kind: 'cash_in' | 'cash_out';
  amount: bigint;
  reason: string;
}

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
 * Cash shifts (POS-02): the working period of one store's drawer and the
 * cash ledger (`cash_operations`) of the counter. Sales take the open shift
 * `FOR SHARE` (`lockOpenShift`) and write their payment operation
 * (`recordPayment`) in the sale's transaction; close and cash in / out take
 * it `FOR UPDATE`, so a close waits for sales in flight and a sale that
 * waited for a close finds the shift closed. Lock order in a sale: idempotency
 * key, shift, stock rows; close and cash operations lock only the shift.
 */
@Injectable()
export class CashShifts implements OnModuleInit {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly locations: LocationsService,
    private readonly users: UsersService,
    private readonly orders: OrdersService,
    private readonly moneySources: MoneySourceRegistry,
    private readonly refundDrawer: CounterRefundDrawer,
    private readonly fiscal: FiscalDocuments,
    private readonly receiptLines: OrderReceiptLines,
    private readonly settings: SettingsService,
  ) {}

  onModuleInit(): void {
    // Counter refunds (PAY-03) run in the store's shift: payments reaches the
    // drawer only through this port.
    this.refundDrawer.register({
      lockForRefund: (tx, locationId) =>
        this.lockShiftForRefund(tx, locationId),
      record: (tx, input) => this.recordRefund(tx, input),
    });
    // Shift amounts are in the network currency: any shift locks it.
    this.moneySources.register('pos', async () => {
      const rows = await this.db
        .select({ one: sql<number>`1` })
        .from(cashShifts)
        .limit(1);
      return rows.length > 0;
    });
  }

  /** The open shift of a store and the last closed one; `403`, `404`. */
  async current(
    user: AuthenticatedUser,
    locationId: string,
  ): Promise<CurrentShiftView> {
    await this.assertActiveStore(user, locationId);
    const [open] = await this.db
      .select()
      .from(cashShifts)
      .where(
        and(eq(cashShifts.locationId, locationId), isNull(cashShifts.closedAt)),
      );
    const [closed] = await this.db
      .select()
      .from(cashShifts)
      .where(
        and(
          eq(cashShifts.locationId, locationId),
          isNotNull(cashShifts.closedAt),
        ),
      )
      .orderBy(desc(cashShifts.closedAt), desc(cashShifts.id))
      .limit(1);
    return {
      current: open ? (await this.views([open]))[0] : null,
      lastClosed: closed
        ? { closedAt: closed.closedAt!, countedCash: closed.countedCash! }
        : null,
    };
  }

  /**
   * Opens the shift of a store with the counted opening cash. `403`, `404`
   * (not an active store), `409 shift_already_open` (with the open shift's
   * id): the unique index decides when two opens race. The shift copies the
   * cash rounding step of the settings and keeps it; `409
   * cash_rounding_unsupported` when the fiscal provider cannot register that
   * step.
   */
  async open(
    user: AuthenticatedUser,
    locationId: string,
    openingCash: bigint,
  ): Promise<ShiftView> {
    await this.assertActiveStore(user, locationId);
    try {
      const row = await this.db.transaction(async (tx) => {
        const { cashRoundingStep } = await this.settings.read(tx);
        if (
          cashRoundingStep !== null &&
          !this.fiscal.supportsCashRoundingStep(locationId, cashRoundingStep)
        ) {
          conflict(
            CASH_ROUNDING_UNSUPPORTED,
            'The fiscal provider cannot register cash rounded to the configured step: change the cash rounding step in the settings',
            { cashRoundingStep },
          );
        }
        const [created] = await tx
          .insert(cashShifts)
          .values({
            locationId,
            openedBy: user.id,
            openingCash,
            cashRoundingStep,
          })
          .returning();
        await this.fiscal.openShift(tx, {
          locationId,
          cashShiftId: created.id,
          openingCash,
          userId: user.id,
        });
        return created;
      });
      return (await this.views([row]))[0];
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const [open] = await this.db
        .select({ id: cashShifts.id })
        .from(cashShifts)
        .where(
          and(
            eq(cashShifts.locationId, locationId),
            isNull(cashShifts.closedAt),
          ),
        );
      return conflict(
        SHIFT_ALREADY_OPEN,
        'The store already has an open shift',
        { shiftId: open?.id },
      );
    }
  }

  /**
   * Cash in / out under the shift lock. A repeat of the key returns the
   * stored operation (also after the shift closed); a key of another shift
   * is `409`. `409 shift_closed`, `409 insufficient_cash` (cash out above
   * the expected cash).
   */
  async addOperation(
    user: AuthenticatedUser,
    shiftId: string,
    key: string,
    input: NewCashOperation,
  ): Promise<OperationView> {
    const row = await this.db.transaction(async (tx) => {
      const shift = await this.lockShift(tx, user, shiftId);
      const [existing] = await tx
        .select()
        .from(cashOperations)
        .where(eq(cashOperations.idempotencyKey, key));
      if (existing) {
        if (existing.shiftId !== shift.id) {
          conflict(
            'idempotency_key_reused',
            'This idempotency key was used in another shift',
          );
        }
        // A repeat of the key: its service receipt was recorded the first time.
        return existing;
      }
      if (shift.closedAt) {
        conflict(SHIFT_CLOSED, 'The shift is closed');
      }
      if (input.kind === 'cash_out') {
        const totals = (await this.totals(tx, [shift.id])).get(shift.id);
        const expected = expectedCash(
          shift.openingCash,
          totals ?? emptyTotals(),
        );
        if (input.amount > expected) {
          conflict(
            INSUFFICIENT_CASH,
            'The cash out is larger than the expected cash in the drawer',
            { expectedCash: expected.toString() },
          );
        }
      }
      try {
        const [created] = await tx
          .insert(cashOperations)
          .values({
            shiftId: shift.id,
            kind: input.kind,
            method: 'cash',
            amount: input.amount,
            reason: input.reason,
            idempotencyKey: key,
            userId: user.id,
            createdAt: sql`clock_timestamp()`,
          })
          .returning();
        await this.fiscal.recordServiceOperation(tx, {
          kind: input.kind,
          cashShiftId: shift.id,
          cashOperationId: created.id,
          amount: input.amount,
          userId: user.id,
        });
        return created;
      } catch (error) {
        if (isUniqueViolation(error)) {
          return conflict(
            'idempotency_key_reused',
            'This idempotency key was used in another shift',
          );
        }
        throw error;
      }
    });
    return (await this.operationViews([row]))[0];
  }

  /**
   * Closes the shift: the expected cash is computed under the lock and
   * stored with the counted cash. `403`, `404`, `409 shift_closed`.
   */
  async close(
    user: AuthenticatedUser,
    shiftId: string,
    input: { countedCash: bigint; note?: string },
  ): Promise<ShiftView> {
    const closed = await this.db.transaction(async (tx) => {
      const shift = await this.lockShift(tx, user, shiftId);
      if (shift.closedAt) conflict(SHIFT_CLOSED, 'The shift is already closed');
      const totals = (await this.totals(tx, [shift.id])).get(shift.id);
      const [row] = await tx
        .update(cashShifts)
        .set({
          closedBy: user.id,
          closedAt: sql`clock_timestamp()`,
          expectedCash: expectedCash(
            shift.openingCash,
            totals ?? emptyTotals(),
          ),
          countedCash: input.countedCash,
          closeNote: input.note ?? null,
        })
        .where(eq(cashShifts.id, shift.id))
        .returning();
      await this.fiscal.closeShift(tx, {
        cashShiftId: shift.id,
        userId: user.id,
      });
      return row;
    });
    return (await this.views([closed]))[0];
  }

  async get(user: AuthenticatedUser, shiftId: string): Promise<ShiftView> {
    return (await this.views([await this.readShift(user, shiftId)]))[0];
  }

  /** Newest first; a florist sees only the shifts of their stores. */
  async list(
    user: AuthenticatedUser,
    query: {
      limit: number;
      cursor?: string;
      locationId?: string;
      state?: 'open' | 'closed';
    },
  ): Promise<ShiftPage> {
    if (query.locationId) assertLocationAccess(user, query.locationId);
    const scope = user.locations;
    if (scope !== 'all' && !scope.length) {
      return { items: [], nextCursor: null };
    }
    const rows = await this.db
      .select()
      .from(cashShifts)
      .where(
        and(
          query.locationId
            ? eq(cashShifts.locationId, query.locationId)
            : undefined,
          scope === 'all'
            ? undefined
            : inArray(cashShifts.locationId, [...scope]),
          query.state === 'open' ? isNull(cashShifts.closedAt) : undefined,
          query.state === 'closed' ? isNotNull(cashShifts.closedAt) : undefined,
          query.cursor ? lt(cashShifts.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(cashShifts.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    return {
      items: await this.views(page.items),
      nextCursor: page.nextCursor,
    };
  }

  /** The operations of a shift, newest first. */
  async operations(
    user: AuthenticatedUser,
    shiftId: string,
    query: { limit: number; cursor?: string },
  ): Promise<OperationPage> {
    await this.readShift(user, shiftId);
    const rows = await this.db
      .select()
      .from(cashOperations)
      .where(
        and(
          eq(cashOperations.shiftId, shiftId),
          query.cursor ? lt(cashOperations.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(cashOperations.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    return {
      items: await this.operationViews(page.items),
      nextCursor: page.nextCursor,
    };
  }

  /**
   * For a sale: the open shift of the store, locked `FOR SHARE` for the rest
   * of the transaction (the row carries the shift's `cashRoundingStep`).
   * `409 shift_not_open` when there is none, also when a close committed
   * while the sale waited for the lock.
   */
  async lockOpenShift(
    tx: Transaction,
    locationId: string,
  ): Promise<CashShiftRow> {
    const [shift] = await tx
      .select()
      .from(cashShifts)
      .where(
        and(eq(cashShifts.locationId, locationId), isNull(cashShifts.closedAt)),
      )
      .for('share');
    if (!shift) {
      return conflict(
        SHIFT_NOT_OPEN,
        'The store has no open shift: open a shift to sell',
      );
    }
    return shift;
  }

  /**
   * Writes the `payment` operation of a counter payment in the sale's
   * transaction; the caller holds the shift lock.
   */
  async recordPayment(
    tx: Transaction,
    input: {
      shiftId: string;
      paymentId: string;
      orderId: string;
      method: CashOperationMethod;
      amount: bigint;
      /** Signed cash rounding (POS-07), 0 for a card payment. */
      cashRounding: bigint;
      /** The shift's step, from `lockOpenShift`. */
      cashRoundingStep: number | null;
      userId: string;
    },
  ): Promise<void> {
    if (input.method === 'card' && input.cashRounding !== 0n) {
      throw new Error('A card payment has no cash rounding');
    }
    const [operation] = await tx
      .insert(cashOperations)
      .values({
        shiftId: input.shiftId,
        kind: 'payment' satisfies CashOperationKind,
        method: input.method,
        amount: input.amount,
        cashRounding: input.cashRounding,
        paymentId: input.paymentId,
        orderId: input.orderId,
        userId: input.userId,
        createdAt: sql`clock_timestamp()`,
      })
      .returning({ id: cashOperations.id });
    // A shift opened without fiscalization records no receipts (FSC-01).
    if (!(await this.fiscal.isFiscalShift(tx, input.shiftId))) return;
    const { orderNumber, sources } = await this.receiptLines.forOrder(
      tx,
      input.orderId,
    );
    await this.fiscal.recordReceipt(tx, {
      kind: 'sale',
      cashShiftId: input.shiftId,
      cashOperationId: operation.id,
      orderId: input.orderId,
      orderNumber,
      paymentId: input.paymentId,
      refundId: null,
      method: input.method,
      amount: input.amount,
      cashRounding: input.cashRounding,
      cashRoundingStep: input.cashRoundingStep,
      lines: allocateReceiptLines(input.amount, sources),
      userId: input.userId,
    });
  }

  /**
   * For a counter refund (PAY-03): the open shift of the store locked `FOR
   * UPDATE` (a refund and a sale or a close serialize on it) with its expected
   * cash. `409 shift_not_open` when there is none.
   */
  private async lockShiftForRefund(
    tx: Transaction,
    locationId: string,
  ): Promise<LockedShift> {
    const [shift] = await tx
      .select()
      .from(cashShifts)
      .where(
        and(eq(cashShifts.locationId, locationId), isNull(cashShifts.closedAt)),
      )
      .for('update');
    if (!shift) {
      return conflict(
        SHIFT_NOT_OPEN,
        'The store has no open shift: open a shift to refund at the counter',
      );
    }
    const totals = (await this.totals(tx, [shift.id])).get(shift.id);
    return {
      shiftId: shift.id,
      expectedCash: expectedCash(shift.openingCash, totals ?? emptyTotals()),
      cashRoundingStep: shift.cashRoundingStep,
    };
  }

  /** Writes the `refund` operation of a counter refund; the caller holds the shift lock. */
  private async recordRefund(
    tx: Transaction,
    input: {
      shiftId: string;
      refundId: string;
      paymentId: string;
      returnAuthorizationId: string | null;
      orderId: string;
      method: CashOperationMethod;
      amount: bigint;
      cashRounding: bigint;
      userId: string;
    },
  ): Promise<void> {
    if (input.method === 'card' && input.cashRounding !== 0n) {
      throw new Error('A card refund has no cash rounding');
    }
    const [operation] = await tx
      .insert(cashOperations)
      .values({
        shiftId: input.shiftId,
        kind: 'refund' satisfies CashOperationKind,
        method: input.method,
        amount: input.amount,
        cashRounding: input.cashRounding,
        refundId: input.refundId,
        orderId: input.orderId,
        userId: input.userId,
        createdAt: sql`clock_timestamp()`,
      })
      .returning({ id: cashOperations.id });
    if (!(await this.fiscal.isFiscalShift(tx, input.shiftId))) return;
    const [{ cashRoundingStep }] = await tx
      .select({ cashRoundingStep: cashShifts.cashRoundingStep })
      .from(cashShifts)
      .where(eq(cashShifts.id, input.shiftId));
    // A refund for a return lists the returned pieces, any other the order.
    const { orderNumber, sources } = input.returnAuthorizationId
      ? await this.receiptLines.forReturn(tx, input.returnAuthorizationId)
      : await this.receiptLines.forOrder(tx, input.orderId);
    await this.fiscal.recordReceipt(tx, {
      kind: 'return',
      cashShiftId: input.shiftId,
      cashOperationId: operation.id,
      orderId: input.orderId,
      orderNumber,
      paymentId: input.paymentId,
      refundId: input.refundId,
      method: input.method,
      amount: input.amount,
      cashRounding: input.cashRounding,
      cashRoundingStep,
      lines: allocateReceiptLines(input.amount, sources),
      userId: input.userId,
    });
  }

  /** `403`, `404` unless an active store. */
  private async assertActiveStore(
    user: AuthenticatedUser,
    locationId: string,
  ): Promise<void> {
    assertLocationAccess(user, locationId);
    if (!(await this.locations.isActiveStore(locationId))) {
      throw new NotFoundException('Store not found');
    }
  }

  private async readShift(
    user: AuthenticatedUser,
    shiftId: string,
  ): Promise<CashShiftRow> {
    const [shift] = await this.db
      .select()
      .from(cashShifts)
      .where(eq(cashShifts.id, shiftId));
    if (!shift) throw new NotFoundException('Shift not found');
    assertLocationAccess(user, shift.locationId);
    return shift;
  }

  /** The shift row `FOR UPDATE`; `404`, `403`. */
  private async lockShift(
    tx: Transaction,
    user: AuthenticatedUser,
    shiftId: string,
  ): Promise<CashShiftRow> {
    const [shift] = await tx
      .select()
      .from(cashShifts)
      .where(eq(cashShifts.id, shiftId))
      .for('update');
    if (!shift) throw new NotFoundException('Shift not found');
    assertLocationAccess(user, shift.locationId);
    return shift;
  }

  /** Sums of the operations per shift; shifts without operations are absent. */
  private async totals(
    db: Database | Transaction,
    shiftIds: string[],
  ): Promise<Map<string, ShiftTotals>> {
    if (!shiftIds.length) return new Map();
    const { kind, method, amount, cashRounding } = cashOperations;
    const rows = await db
      .select({
        shiftId: cashOperations.shiftId,
        cashCount: sql<number>`(count(*) filter (where ${kind} = 'payment' and ${method} = 'cash'))::int`,
        cashAmount: sql<string>`coalesce(sum(${amount}) filter (where ${kind} = 'payment' and ${method} = 'cash'), 0)::text`,
        cardCount: sql<number>`(count(*) filter (where ${kind} = 'payment' and ${method} = 'card'))::int`,
        cardAmount: sql<string>`coalesce(sum(${amount}) filter (where ${kind} = 'payment' and ${method} = 'card'), 0)::text`,
        cashRefundCount: sql<number>`(count(*) filter (where ${kind} = 'refund' and ${method} = 'cash'))::int`,
        cashRefundAmount: sql<string>`coalesce(sum(${amount}) filter (where ${kind} = 'refund' and ${method} = 'cash'), 0)::text`,
        cardRefundCount: sql<number>`(count(*) filter (where ${kind} = 'refund' and ${method} = 'card'))::int`,
        cardRefundAmount: sql<string>`coalesce(sum(${amount}) filter (where ${kind} = 'refund' and ${method} = 'card'), 0)::text`,
        cashIn: sql<string>`coalesce(sum(${amount}) filter (where ${kind} = 'cash_in'), 0)::text`,
        cashOut: sql<string>`coalesce(sum(${amount}) filter (where ${kind} = 'cash_out'), 0)::text`,
        cashPaymentsRounding: sql<string>`coalesce(sum(${cashRounding}) filter (where ${kind} = 'payment' and ${method} = 'cash'), 0)::text`,
        cashRefundsRounding: sql<string>`coalesce(sum(${cashRounding}) filter (where ${kind} = 'refund' and ${method} = 'cash'), 0)::text`,
      })
      .from(cashOperations)
      .where(inArray(cashOperations.shiftId, shiftIds))
      .groupBy(cashOperations.shiftId);
    return new Map(
      rows.map((r) => [
        r.shiftId,
        {
          cashPayments: { count: r.cashCount, amount: BigInt(r.cashAmount) },
          cardPayments: { count: r.cardCount, amount: BigInt(r.cardAmount) },
          cashRefunds: {
            count: r.cashRefundCount,
            amount: BigInt(r.cashRefundAmount),
          },
          cardRefunds: {
            count: r.cardRefundCount,
            amount: BigInt(r.cardRefundAmount),
          },
          cashIn: BigInt(r.cashIn),
          cashOut: BigInt(r.cashOut),
          cashPaymentsRounding: BigInt(r.cashPaymentsRounding),
          cashRefundsRounding: BigInt(r.cashRefundsRounding),
        },
      ]),
    );
  }

  /** Shifts with staff names and live or stored totals. */
  private async views(shifts: CashShiftRow[]): Promise<ShiftView[]> {
    if (!shifts.length) return [];
    const [totals, names] = await Promise.all([
      this.totals(
        this.db,
        shifts.map((s) => s.id),
      ),
      this.users.namesByIds([
        ...new Set(
          shifts.flatMap((s) => [s.openedBy, s.closedBy].filter(Boolean)),
        ),
      ] as string[]),
    ]);
    const ref = (id: string): StaffRef => ({
      id,
      name: names.get(id) ?? UNKNOWN_NAME,
    });
    return shifts.map((shift) => {
      const sums = totals.get(shift.id) ?? emptyTotals();
      const closed = shift.closedAt !== null;
      const expected = closed
        ? shift.expectedCash!
        : expectedCash(shift.openingCash, sums);
      return {
        shift,
        openedBy: ref(shift.openedBy),
        closedBy: shift.closedBy ? ref(shift.closedBy) : null,
        summary: {
          ...sums,
          expectedCash: expected,
          difference: closed
            ? cashDifference(shift.countedCash!, expected)
            : null,
        },
      };
    });
  }

  private async operationViews(
    rows: CashOperationRow[],
  ): Promise<OperationView[]> {
    if (!rows.length) return [];
    const [names, numbers] = await Promise.all([
      this.users.namesByIds([...new Set(rows.map((r) => r.userId))]),
      this.orders.numbersByIds(
        rows.map((r) => r.orderId).filter((id): id is string => id !== null),
      ),
    ]);
    return rows.map((operation) => ({
      operation,
      orderNumber: operation.orderId
        ? (numbers.get(operation.orderId) ?? null)
        : null,
      user: {
        id: operation.userId,
        name: names.get(operation.userId) ?? UNKNOWN_NAME,
      },
    }));
  }
}
