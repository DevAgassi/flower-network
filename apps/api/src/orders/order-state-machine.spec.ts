import { describe, expect, it } from 'vitest';
import {
  type ShipmentMethod,
  shipmentMethod,
  type ShipmentState,
  shipmentState,
} from '../fulfillment/fulfillment.schema.js';
import { nextShipmentState } from '../fulfillment/shipment-state-machine.js';
import {
  nextOrderState,
  nextPaymentState,
  ORDER_EVENTS,
  type OrderEvent,
  PAYMENT_EVENTS,
  type PaymentEvent,
  refundEvent,
  SHIPMENT_EVENT_OF,
} from './order-state-machine.js';
import {
  orderPaymentState,
  orderShipmentState,
  orderState,
  type OrderPaymentState,
  type OrderState,
} from './orders.schema.js';

/** Every allowed (state, event) → next state; anything else is forbidden. */
const ORDER_ALLOWED: Partial<
  Record<OrderState, Partial<Record<OrderEvent, OrderState>>>
> = {
  placed: { confirm: 'confirmed', cancel: 'cancelled', sell: 'completed' },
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
  in_delivery: { complete: 'completed', return: 'returned' },
  completed: { return: 'returned' },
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
    for (const state of ['cancelled', 'pickup_expired', 'returned'] as const) {
      expect(ORDER_EVENTS.map((e) => nextOrderState(state, e))).toEqual(
        ORDER_EVENTS.map(() => null),
      );
    }
  });
});

/**
 * The shipment state each order state implies, per method (`null`: the order
 * cannot be in that state with that method). `db:verify` checks the same.
 */
const SHIPMENT_STATE_OF: Record<
  ShipmentMethod,
  Record<OrderState, ShipmentState | null>
> = {
  pickup: {
    placed: 'pending',
    confirmed: 'pending',
    assembling: 'pending',
    ready_for_pickup: 'ready',
    in_delivery: null,
    completed: 'delivered',
    cancelled: 'cancelled',
    pickup_expired: 'cancelled',
    returned: 'returned',
  },
  courier: {
    placed: 'pending',
    confirmed: 'pending',
    assembling: 'pending',
    ready_for_pickup: null,
    in_delivery: 'shipped',
    completed: 'delivered',
    cancelled: 'cancelled',
    pickup_expired: null,
    returned: 'returned',
  },
};

describe('order events moving the shipment', () => {
  const cases = shipmentMethod.enumValues.flatMap((method) =>
    orderState.enumValues.flatMap((state) =>
      ORDER_EVENTS.map((event) => [method, state, event] as const),
    ),
  );

  // From every reachable (method, order state), an event either is refused
  // by one of the machines or lands both in a consistent pair.
  it.each(cases)('%s: %s + %s', (method, state, event) => {
    const shipment = SHIPMENT_STATE_OF[method][state];
    if (!shipment) return;
    const nextOrder = nextOrderState(state, event);
    if (!nextOrder) return;
    const shipmentEvent = SHIPMENT_EVENT_OF[event];
    const nextShipment = shipmentEvent
      ? nextShipmentState(shipment, method, shipmentEvent)
      : shipment;
    if (event === 'sell' && method === 'courier') {
      // A counter sale is a pickup: the shipment refuses `hand_over` for a courier.
      expect(nextShipment).toBeNull();
      return;
    }
    const expected = SHIPMENT_STATE_OF[method][nextOrder];
    // Refused by the shipment ⇔ the order state is impossible for the method.
    expect(nextShipment).toBe(expected);
  });

  it('guards mark_ready and dispatch by the method', () => {
    const after = (method: ShipmentMethod, event: 'mark_ready' | 'dispatch') =>
      nextShipmentState('pending', method, SHIPMENT_EVENT_OF[event]);
    expect(after('pickup', 'mark_ready')).toBe('ready');
    expect(after('pickup', 'dispatch')).toBeNull();
    expect(after('courier', 'dispatch')).toBe('shipped');
    expect(after('courier', 'mark_ready')).toBeNull();
  });

  it('guards sell by the method: a counter sale hands the pickup over', () => {
    expect(nextShipmentState('pending', 'pickup', SHIPMENT_EVENT_OF.sell)).toBe(
      'delivered',
    );
    expect(
      nextShipmentState('pending', 'courier', SHIPMENT_EVENT_OF.sell),
    ).toBeNull();
    expect(nextOrderState('placed', 'sell')).toBe('completed');
    expect(nextOrderState('confirmed', 'sell')).toBeNull();
  });

  it('returns only what left the store: in_delivery and completed', () => {
    expect(nextOrderState('in_delivery', 'return')).toBe('returned');
    expect(nextOrderState('completed', 'return')).toBe('returned');
    expect(nextOrderState('ready_for_pickup', 'return')).toBeNull();
    const ret = SHIPMENT_EVENT_OF.return;
    expect(nextShipmentState('shipped', 'courier', ret)).toBe('returned');
    expect(nextShipmentState('delivered', 'pickup', ret)).toBe('returned');
    expect(nextShipmentState('ready', 'pickup', ret)).toBeNull();
  });

  it('keeps the order-level shipment states equal to the shipment states', () => {
    expect(orderShipmentState.enumValues).toEqual(shipmentState.enumValues);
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

describe('refundEvent', () => {
  const order = (
    paymentState: OrderPaymentState,
    paymentTotal: bigint,
    refundTotal: bigint,
    total = 10_000n,
  ) => ({ paymentState, total, paymentTotal, refundTotal });

  it('refunds when nothing is left', () => {
    expect(refundEvent(order('paid', 10_000n, 10_000n))).toBe('refund');
    expect(refundEvent(order('partially_refunded', 10_000n, 10_000n))).toBe(
      'refund',
    );
  });

  it('refunds partially when the net no longer covers the total', () => {
    expect(refundEvent(order('paid', 10_000n, 1n))).toBe('refund_partially');
  });

  it('keeps an already partially refunded order as it is', () => {
    expect(refundEvent(order('partially_refunded', 10_000n, 2_000n))).toBe(
      null,
    );
  });

  it('keeps paid when a surplus went back', () => {
    expect(refundEvent(order('paid', 20_000n, 10_000n))).toBe(null);
  });

  it('refunds a cancelled order in full', () => {
    expect(refundEvent(order('paid', 10_000n, 10_000n, 10_000n))).toBe(
      'refund',
    );
  });

  it('moves nothing from a state the machine does not allow', () => {
    expect(refundEvent(order('refunded', 10_000n, 10_000n))).toBe(null);
    expect(refundEvent(order('pending', 0n, 0n))).toBe(null);
  });
});
