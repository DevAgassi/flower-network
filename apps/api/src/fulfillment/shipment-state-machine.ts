import type { ShipmentMethod, ShipmentState } from './fulfillment.schema.js';

/** One event of the shipment machine: allowed states, methods, the target. */
interface ShipmentTransition {
  from: readonly ShipmentState[];
  to: ShipmentState;
  /** Shipment methods the event applies to. */
  methods: readonly ShipmentMethod[];
}

/**
 * Shipment machine (FUL-01). `ready` is the pickup path, `ship` the courier
 * path: the method guard is part of the table, so the order cannot go
 * `ready_for_pickup` with a courier or `in_delivery` with a pickup. Driven by
 * order events through `OrderTransitions`, never by hand.
 */
export const SHIPMENT_STATE_MACHINE = {
  ready: { from: ['pending'], to: 'ready', methods: ['pickup'] },
  ship: { from: ['pending'], to: 'shipped', methods: ['courier'] },
  deliver: {
    from: ['ready', 'shipped'],
    to: 'delivered',
    methods: ['pickup', 'courier'],
  },
  // A counter sale: the goods leave with the customer at once (POS-01).
  hand_over: { from: ['pending'], to: 'delivered', methods: ['pickup'] },
  cancel: {
    from: ['pending', 'ready'],
    to: 'cancelled',
    methods: ['pickup', 'courier'],
  },
  // The goods came back to the shop (ORD-04): a failed delivery or a return.
  return: {
    from: ['shipped', 'delivered'],
    to: 'returned',
    methods: ['pickup', 'courier'],
  },
} as const satisfies Readonly<Record<string, ShipmentTransition>>;

export type ShipmentEvent = keyof typeof SHIPMENT_STATE_MACHINE;
export const SHIPMENT_EVENTS = Object.keys(
  SHIPMENT_STATE_MACHINE,
) as ShipmentEvent[];

/**
 * The state `event` leads a shipment with `method` to from `current`, or
 * `null` when the state or the method does not allow it.
 */
export function nextShipmentState(
  current: ShipmentState,
  method: ShipmentMethod,
  event: ShipmentEvent,
): ShipmentState | null {
  const transition: ShipmentTransition = SHIPMENT_STATE_MACHINE[event];
  return transition.from.includes(current) &&
    transition.methods.includes(method)
    ? transition.to
    : null;
}
