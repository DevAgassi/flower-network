import type { ApiSchemas } from '@flower/api-client';

type StaffOrder = ApiSchemas['StaffOrder'];
export type OrderEvent = ApiSchemas['StaffOrderEvent'];

/** Every order state, in the order an order goes through them. */
export const ORDER_STATES = [
  'placed',
  'confirmed',
  'assembling',
  'ready_for_pickup',
  'in_delivery',
  'completed',
  'cancelled',
  'pickup_expired',
  'returned',
] as const satisfies readonly StaffOrder['state'][];

export const ORDER_CHANNELS = [
  'online',
  'pos',
] as const satisfies readonly StaffOrder['channel'][];

/** What decides the next step of an order. */
export type StepInput = Pick<
  StaffOrder,
  'state' | 'paymentMethod' | 'paymentState'
> & { shipment: Pick<StaffOrder['shipment'], 'method'> };

/** The event to send (its label is `orders.actions.<event>`), or why there is none yet (`orders.hints.<hint>`). */
export type OrderStep =
  | { event: OrderEvent; hint?: undefined }
  | { event?: undefined; hint: 'awaitingPayment' | 'payAtCounter' | 'notPaid' };

/**
 * The step that moves the order forward, or null in a final state. It only
 * suggests: the state machine of the API decides (docs/modules/orders/order-states.md).
 */
export function nextStep(order: StepInput): OrderStep | null {
  switch (order.state) {
    case 'placed':
      return order.paymentMethod === 'in_store' || order.paymentState === 'paid'
        ? { event: 'confirm' }
        : { hint: 'awaitingPayment' };
    case 'confirmed':
      return { event: 'start_assembly' };
    case 'assembling':
      return {
        event: order.shipment.method === 'pickup' ? 'mark_ready' : 'dispatch',
      };
    case 'ready_for_pickup':
    case 'in_delivery':
      if (
        order.paymentState === 'paid' ||
        order.paymentState === 'partially_refunded'
      ) {
        return { event: 'complete' };
      }
      // The counter takes the money and hands the order over in one step.
      return order.state === 'ready_for_pickup' &&
        order.paymentMethod === 'in_store' &&
        order.paymentState === 'pending'
        ? { hint: 'payAtCounter' }
        : { hint: 'notPaid' };
    default:
      return null;
  }
}

/** Until the goods leave the store: with the courier it is a return, not a cancel. */
export function isCancellable(state: StaffOrder['state']): boolean {
  return (
    state === 'placed' ||
    state === 'confirmed' ||
    state === 'assembling' ||
    state === 'ready_for_pickup'
  );
}

/** The goods have left the store, so they can come back. */
export function isReturnable(state: StaffOrder['state']): boolean {
  return state === 'in_delivery' || state === 'completed';
}

type Limits = ApiSchemas['RefundablePayment']['limits'];

/** Some payment of the order can be refunded now, for any reason. */
export function isRefundable(payments: readonly { limits: Limits }[]): boolean {
  return payments.some(({ limits }) =>
    Object.values(limits).some((limit) => limit !== null && BigInt(limit) > 0n),
  );
}

/** A closed order that still holds the customer's money. */
export function owesMoney(
  order: Pick<StaffOrder, 'state' | 'paymentTotal' | 'refundTotal'>,
): boolean {
  return (
    (order.state === 'cancelled' || order.state === 'pickup_expired') &&
    BigInt(order.paymentTotal) > BigInt(order.refundTotal)
  );
}
