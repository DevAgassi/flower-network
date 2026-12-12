import { describe, expect, it } from 'vitest';
import {
  type ShipmentMethod,
  shipmentMethod,
  type ShipmentState,
} from './fulfillment.schema.js';
import {
  nextShipmentState,
  SHIPMENT_EVENTS,
  type ShipmentEvent,
} from './shipment-state-machine.js';

/** Every allowed (method, state, event) → next state; the rest is refused. */
const ALLOWED: Record<
  ShipmentMethod,
  Partial<Record<ShipmentState, Partial<Record<ShipmentEvent, ShipmentState>>>>
> = {
  pickup: {
    pending: { ready: 'ready', hand_over: 'delivered', cancel: 'cancelled' },
    ready: { deliver: 'delivered', cancel: 'cancelled' },
    delivered: { return: 'returned' },
  },
  courier: {
    pending: { ship: 'shipped', cancel: 'cancelled' },
    shipped: { deliver: 'delivered', return: 'returned' },
    delivered: { return: 'returned' },
  },
};

/** States a shipment of each method can be in; the others never occur. */
const REACHABLE: Record<ShipmentMethod, readonly ShipmentState[]> = {
  pickup: ['pending', 'ready', 'delivered', 'cancelled', 'returned'],
  courier: ['pending', 'shipped', 'delivered', 'cancelled', 'returned'],
};

describe('shipment state machine', () => {
  const cases = shipmentMethod.enumValues.flatMap((method) =>
    REACHABLE[method].flatMap((state) =>
      SHIPMENT_EVENTS.map((event) => [method, state, event] as const),
    ),
  );

  it.each(cases)('%s: %s + %s', (method, state, event) => {
    expect(nextShipmentState(state, method, event)).toBe(
      ALLOWED[method][state]?.[event] ?? null,
    );
  });

  it('has no way out of a terminal state', () => {
    for (const method of shipmentMethod.enumValues) {
      for (const state of ['cancelled', 'returned'] as const) {
        expect(
          SHIPMENT_EVENTS.map((e) => nextShipmentState(state, method, e)),
        ).toEqual(SHIPMENT_EVENTS.map(() => null));
      }
    }
  });
});
