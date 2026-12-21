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

/**
 * Topic of the outbox message written when an order's sale is posted (ANL-02):
 * in the transaction that writes its first `sale_online` / `sale_pos`
 * movements (counter `sell`, courier `dispatch`, pickup `complete`). Both
 * channels publish it; an order that consumed no stock publishes nothing.
 */
export const ORDER_SALE_POSTED_TOPIC = 'orders.sale-posted';

/**
 * Payload of `orders.sale-posted`: a snapshot of the sold order, the same
 * figures `mv_daily_location_sales` sums. Money is minor units of the network
 * currency as a decimal string (JSON has no bigint).
 */
export interface OrderSalePostedPayload {
  orderId: string;
  locationId: string;
  channel: OrderRow['channel'];
  /**
   * The posting transaction's time, ISO 8601 with microseconds: equal to the
   * `created_at` of the sale movements, which the views group by.
   */
  postedAt: string;
  /** Sum of `order_items.qty`. */
  itemsQty: number;
  /** `item_total + adjustment_total`. */
  goodsRevenue: string;
  /** `shipment_total`. */
  shippingRevenue: string;
  /** Sum of `order_items.cost` after the FIFO costs are set. */
  cost: string;
}
