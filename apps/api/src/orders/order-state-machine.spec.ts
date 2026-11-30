import { describe, expect, it } from 'vitest';
import {
  nextOrderState,
  nextPaymentState,
  ORDER_EVENTS,
  type OrderEvent,
  PAYMENT_EVENTS,
  type PaymentEvent,
} from './order-state-machine.js';
import {
  orderPaymentState,
  orderState,
  type OrderPaymentState,
  type OrderState,
} from './orders.schema.js';

/** Every allowed (state, event) → next state; anything else is forbidden. */
const ORDER_ALLOWED: Partial<
  Record<OrderState, Partial<Record<OrderEvent, OrderState>>>
> = {
  placed: { confirm: 'confirmed', cancel: 'cancelled' },
  confirmed: { start_assembly: 'assembling', cancel: 'cancelled' },
  assembling: {
    mark_ready: 'ready_for_pickup',
    dispatch: 'in_delivery',
    cancel: 'cancelled',
  },
  ready_for_pickup: {
    complete: 'completed',
    cancel: 'cancelled',
    expire_pickup: 'pickup_expired',
  },
  in_delivery: { complete: 'completed' },
};

const PAYMENT_ALLOWED: Partial<
  Record<OrderPaymentState, Partial<Record<PaymentEvent, OrderPaymentState>>>
> = {
  pending: { pay: 'paid', fail: 'failed' },
  failed: { pay: 'paid' },
  paid: { refund: 'refunded', refund_partially: 'partially_refunded' },
  partially_refunded: {
    refund: 'refunded',
    refund_partially: 'partially_refunded',
  },
};

describe('order state machine', () => {
  const pairs = orderState.enumValues.flatMap((state) =>
    ORDER_EVENTS.map((event) => [state, event] as const),
  );

  it.each(pairs)('%s + %s', (state, event) => {
    expect(nextOrderState(state, event)).toBe(
      ORDER_ALLOWED[state]?.[event] ?? null,
    );
  });

  it('has no way out of a terminal state', () => {
    for (const state of ['completed', 'cancelled', 'pickup_expired'] as const) {
      expect(ORDER_EVENTS.map((e) => nextOrderState(state, e))).toEqual(
        ORDER_EVENTS.map(() => null),
      );
    }
  });
});

describe('payment state machine', () => {
  const pairs = orderPaymentState.enumValues.flatMap((state) =>
    PAYMENT_EVENTS.map((event) => [state, event] as const),
  );

  it.each(pairs)('%s + %s', (state, event) => {
    expect(nextPaymentState(state, event)).toBe(
      PAYMENT_ALLOWED[state]?.[event] ?? null,
    );
  });

  it('keeps refunded terminal', () => {
    expect(PAYMENT_EVENTS.map((e) => nextPaymentState('refunded', e))).toEqual(
      PAYMENT_EVENTS.map(() => null),
    );
  });
});
