import type { ShipmentEvent } from '../fulfillment/shipment-state-machine.js';
import type { OrderPaymentState, OrderState } from './orders.schema.js';

/** One event of a machine: the states it may start from and where it leads. */
export interface Transition<S extends string> {
  from: readonly S[];
  to: S;
}

/** A machine: every event it knows, by name. */
export type Machine<S extends string, E extends string> = Readonly<
  Record<E, Transition<S>>
>;

/**
 * Fulfilment state of an order (docs/modules/orders/order-states.md). `cancelled`,
 * `pickup_expired` and `returned` are terminal; `completed` only leads to
 * `returned`. An order with the courier is not cancelled: a failed delivery
 * is a return (ORD-04). `expire_pickup` is the system's (ORD-03 worker),
 * never a staff action; `sell` is the POS sale's (POS-01), only for the `pos`
 * channel (guarded by `OrderTransitions`); `return` is the system's too:
 * `ReturnsService` applies it when every piece of the order is back.
 */
export const ORDER_STATE_MACHINE = {
  confirm: { from: ['placed'], to: 'confirmed' },
  start_assembly: { from: ['confirmed'], to: 'assembling' },
  mark_ready: { from: ['assembling'], to: 'ready_for_pickup' },
  dispatch: { from: ['assembling'], to: 'in_delivery' },
  complete: { from: ['ready_for_pickup', 'in_delivery'], to: 'completed' },
  cancel: {
    from: ['placed', 'confirmed', 'assembling', 'ready_for_pickup'],
    to: 'cancelled',
  },
  expire_pickup: { from: ['ready_for_pickup'], to: 'pickup_expired' },
  // A counter sale (POS-01): paid at once, the goods leave with the customer.
  sell: { from: ['placed'], to: 'completed' },
  // Every piece is back in the shop (ORD-04); no stock consequence here.
  return: { from: ['in_delivery', 'completed'], to: 'returned' },
} as const satisfies Machine<OrderState, string>;

export type OrderEvent = keyof typeof ORDER_STATE_MACHINE;
export const ORDER_EVENTS = Object.keys(ORDER_STATE_MACHINE) as OrderEvent[];

/**
 * The shipment event an order event brings along (FUL-01), applied in the
 * same transaction; `null` when the shipment does not move. The shipment
 * machine refuses `ready` for a courier and `ship` for a pickup, which is
 * what guards `mark_ready` and `dispatch` by the shipment method.
 */
export const SHIPMENT_EVENT_OF = {
  confirm: null,
  start_assembly: null,
  mark_ready: 'ready',
  dispatch: 'ship',
  complete: 'deliver',
  cancel: 'cancel',
  expire_pickup: 'cancel',
  sell: 'hand_over',
  return: 'return',
} as const satisfies Readonly<Record<OrderEvent, ShipmentEvent | null>>;

/**
 * Payment state of an order, independent of the fulfilment state. Driven by
 * payments (PAY-01/PAY-02) and the POS handover (POS-05), never by hand.
 */
export const PAYMENT_STATE_MACHINE = {
  pay: { from: ['pending', 'failed'], to: 'paid' },
  fail: { from: ['pending'], to: 'failed' },
  refund: { from: ['paid', 'partially_refunded'], to: 'refunded' },
  refund_partially: {
    from: ['paid', 'partially_refunded'],
    to: 'partially_refunded',
  },
} as const satisfies Machine<OrderPaymentState, string>;

export type PaymentEvent = keyof typeof PAYMENT_STATE_MACHINE;
export const PAYMENT_EVENTS = Object.keys(
  PAYMENT_STATE_MACHINE,
) as PaymentEvent[];

/** The state `event` leads to from `current`, or `null` if not allowed. */
function nextState<S extends string, E extends string>(
  machine: Machine<S, E>,
  current: S,
  event: E,
): S | null {
  const transition = machine[event];
  return transition.from.includes(current) ? transition.to : null;
}

/** The order state `event` leads to from `current`; `null` if not allowed. */
export const nextOrderState = (
  current: OrderState,
  event: OrderEvent,
): OrderState | null =>
  nextState<OrderState, OrderEvent>(ORDER_STATE_MACHINE, current, event);

/** The payment state `event` leads to from `current`; `null` if not allowed. */
export const nextPaymentState = (
  current: OrderPaymentState,
  event: PaymentEvent,
): OrderPaymentState | null =>
  nextState<OrderPaymentState, PaymentEvent>(
    PAYMENT_STATE_MACHINE,
    current,
    event,
  );

/**
 * The payment event a completed refund leads to (PAY-03), from the order's
 * amounts after `OrderUpdater` recomputed them. Net paid = `paymentTotal -
 * refundTotal`:
 * - nothing left (`<= 0`): `refund`;
 * - less than the order costs: `refund_partially` (goods returned,
 *   compensation, part of a cancelled order's money);
 * - still covering the total: `null`, the order stays `paid` (a surplus
 *   was returned).
 *
 * `null` too when the event would not move the state (already
 * `partially_refunded`) or is not allowed from it.
 */
export function refundEvent(order: {
  paymentState: OrderPaymentState;
  total: bigint;
  paymentTotal: bigint;
  refundTotal: bigint;
}): PaymentEvent | null {
  const net = order.paymentTotal - order.refundTotal;
  const event: PaymentEvent | null =
    net <= 0n ? 'refund' : net < order.total ? 'refund_partially' : null;
  if (!event) return null;
  const to = nextPaymentState(order.paymentState, event);
  return to && to !== order.paymentState ? event : null;
}
