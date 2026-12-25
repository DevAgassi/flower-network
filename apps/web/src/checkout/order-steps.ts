import type { ApiSchemas } from '@flower/api-client';

// Pure helpers of the order page and the order list. No server-only imports,
// so unit tests can load this file.

export type OrderState = ApiSchemas['GuestOrder']['state'];
export type OrderPaymentState = ApiSchemas['GuestOrder']['paymentState'];

/** `wait`: somebody has to act; `way`: it goes on by itself; `done`: over. */
export type StateTone = 'wait' | 'way' | 'done';

const ORDER_TONES: Record<OrderState, StateTone> = {
  placed: 'wait',
  confirmed: 'way',
  assembling: 'way',
  ready_for_pickup: 'way',
  in_delivery: 'way',
  completed: 'done',
  cancelled: 'done',
  pickup_expired: 'done',
  returned: 'done',
};

const PAYMENT_TONES: Record<OrderPaymentState, StateTone> = {
  pending: 'wait',
  failed: 'wait',
  paid: 'way',
  refunded: 'done',
  partially_refunded: 'done',
};

export const orderTone = (state: OrderState) => ORDER_TONES[state];
export const paymentTone = (state: OrderPaymentState) => PAYMENT_TONES[state];

/** A payment nobody waits for any more (the order is cancelled) is not shown. */
export const paymentMatters = (order: {
  state: OrderState;
  paymentState: OrderPaymentState;
}) =>
  orderTone(order.state) !== 'done' ||
  paymentTone(order.paymentState) !== 'wait';

export interface OrderStep {
  state: OrderState;
  /** When the order got there; null for a step ahead. */
  at: string | null;
  phase: 'done' | 'now' | 'next';
}

/** The way of an order without trouble. */
const WAY: Record<'pickup' | 'courier', readonly OrderState[]> = {
  pickup: [
    'placed',
    'confirmed',
    'assembling',
    'ready_for_pickup',
    'completed',
  ],
  courier: ['placed', 'confirmed', 'assembling', 'in_delivery', 'completed'],
};

/**
 * The steps of an order: the states it has been in, then those ahead. An order
 * that left the way (cancelled, returned) has nothing ahead.
 */
export function orderSteps(
  history: readonly { state: OrderState; at: string }[],
  method: 'pickup' | 'courier',
): OrderStep[] {
  const way = WAY[method];
  const last = history.at(-1)?.state;
  const place = last ? way.indexOf(last) : -1;
  const ahead = place < 0 ? [] : way.slice(place + 1);
  return [
    ...history.map(({ state, at }, i) => ({
      state,
      at,
      phase:
        i < history.length - 1 || state === 'completed'
          ? ('done' as const)
          : ('now' as const),
    })),
    ...ahead.map((state) => ({ state, at: null, phase: 'next' as const })),
  ];
}
