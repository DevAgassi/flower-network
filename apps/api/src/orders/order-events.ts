import type { OrderEvent } from './order-state-machine.js';
import type { OrderRow } from './orders.schema.js';

/** Topic of the outbox message written for every order state change (POS-03). */
export const ORDER_STATE_CHANGED_TOPIC = 'orders.state-changed';

/** Payload of `orders.state-changed`; `occurredAt` is an ISO timestamp. */
export interface OrderStateChangedPayload {
  orderId: string;
  number: string;
  locationId: string;
  channel: OrderRow['channel'];
  event: OrderEvent;
  previousState: OrderRow['state'];
  state: OrderRow['state'];
  /** Null when the event touched no shipment. */
  shipmentMethod: 'pickup' | 'courier' | null;
  occurredAt: string;
}
