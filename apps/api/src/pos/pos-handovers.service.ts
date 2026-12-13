import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { roundCash } from '@flower/i18n';
import { DATABASE, type Database } from '../database/database.module.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { assertLocationAccess } from '../identity/location-scope.js';
import { LocationsService } from '../locations/locations.service.js';
import {
  OrderTransitions,
  PAYMENT_REQUIRED,
} from '../orders/order-transitions.service.js';
import {
  type OrderView,
  OrdersService,
  type ReadyPickup,
} from '../orders/orders.service.js';
import type { PaymentRow } from '../payments/payments.schema.js';
import { PaymentsService } from '../payments/payments.service.js';
import { CASH_ROUNDS_TO_ZERO, CashShifts } from './cash-shifts.service.js';
import { POS_TOTAL_CHANGED } from './pos-sales.service.js';

/** What the POS screen sends for a handover (validated by the contract). */
export interface PosHandoverInput {
  payment?: {
    method: 'pos_cash' | 'pos_card';
    amount: bigint;
    /** The cash due the cashier showed; set exactly for `pos_cash`. */
    cashDue?: bigint;
  };
}

/** A handed-over order and the counter payment taken (`null`: paid online). */
export interface PosHandover {
  view: OrderView;
  payment: PaymentRow | null;
}

/** Codes of the `409`s of the handover. */
export const PICKUP_NOT_READY = 'pickup_not_ready';
export const ORDER_ALREADY_PAID = 'order_already_paid';

function conflict(code: string, message: string, extra: object = {}): never {
  throw new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code,
    message,
    ...extra,
  });
}

/**
 * Pickup handover at the counter (POS-05): lists the ready pickup orders of a
 * store and hands one over, taking the counter payment of an unpaid order in
 * the same transaction. Lock order: shift (only when money is taken), order,
 * stock.
 */
@Injectable()
export class PosHandovers {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly orders: OrdersService,
    private readonly payments: PaymentsService,
    private readonly transitions: OrderTransitions,
    private readonly locations: LocationsService,
    private readonly shifts: CashShifts,
  ) {}

  /** Ready pickup orders of a store, oldest first; `403`, `404` as for a sale. */
  async pickups(
    user: AuthenticatedUser,
    locationId: string,
    query: { q?: string; limit: number; cursor?: string },
  ): Promise<{ items: ReadyPickup[]; nextCursor: string | null }> {
    assertLocationAccess(user, locationId);
    if (!(await this.locations.isActiveStore(locationId))) {
      throw new NotFoundException('Store not found');
    }
    return this.orders.readyPickups(this.db, { locationId, ...query });
  }

  /**
   * One transaction: find the order's store (`404`, `403`), lock the open
   * shift when money is taken (`409 shift_not_open`), lock the order and check
   * it: `409 pickup_not_ready` unless `ready_for_pickup`, `order_already_paid`
   * / `payment_required` when the body does not match the payment state,
   * `pos_total_changed` (with the outstanding `total` and `cashDue`) when
   * the amount, or for cash the amount rounded to the shift's step, is not
   * what is owed, `cash_rounds_to_zero` when a cash amount rounds to 0. Then take the counter payment, copy it into the shift and
   * `complete` the order (shipment delivered, stock sold with its cost).
   */
  async handOver(
    user: AuthenticatedUser,
    number: string,
    body: PosHandoverInput,
  ): Promise<PosHandover> {
    return this.db.transaction(async (tx) => {
      const found = await this.orders.locateByNumber(tx, number);
      assertLocationAccess(user, found.locationId);
      const shift = body.payment
        ? await this.shifts.lockOpenShift(tx, found.locationId)
        : null;
      const order = await this.transitions.lockForHandover(tx, found.id);
      if (order.state !== 'ready_for_pickup') {
        conflict(PICKUP_NOT_READY, `The order is ${order.state}`);
      }
      const paid = order.paymentState === 'paid';
      if (paid && body.payment) {
        conflict(ORDER_ALREADY_PAID, 'The order is already paid');
      }
      if (!paid && !body.payment) {
        conflict(
          PAYMENT_REQUIRED,
          'Take the payment before handing the order over',
        );
      }
      let payment: PaymentRow | null = null;
      if (body.payment && shift) {
        const outstanding = order.total - order.paymentTotal;
        if (body.payment.amount !== outstanding) {
          conflict(
            POS_TOTAL_CHANGED,
            'The amount to pay changed since the order was shown',
            {
              total: outstanding.toString(),
              cashDue: roundCash(
                outstanding,
                shift.cashRoundingStep,
              ).toString(),
            },
          );
        }
        const cash = body.payment.method === 'pos_cash';
        const due = cash
          ? roundCash(outstanding, shift.cashRoundingStep)
          : outstanding;
        if (cash && body.payment.cashDue !== due) {
          conflict(
            POS_TOTAL_CHANGED,
            'The cash due changed since the order was shown',
            { total: outstanding.toString(), cashDue: due.toString() },
          );
        }
        if (cash && due === 0n) {
          conflict(
            CASH_ROUNDS_TO_ZERO,
            'The amount rounds to 0 in cash: take the payment by card',
          );
        }
        const cashRounding = due - outstanding;
        payment = await this.payments.recordCounterPayment(tx, {
          orderId: order.id,
          method: body.payment.method,
          amount: outstanding,
          cashRounding,
          actor: user.id,
        });
        await this.shifts.recordPayment(tx, {
          shiftId: shift.id,
          paymentId: payment.id,
          orderId: order.id,
          method: cash ? 'cash' : 'card',
          amount: payment.amount,
          cashRounding,
          cashRoundingStep: shift.cashRoundingStep,
          userId: user.id,
        });
      }
      await this.transitions.changeState(tx, order.id, 'complete', user.id);
      return { view: await this.orders.viewById(tx, order.id), payment };
    });
  }
}
