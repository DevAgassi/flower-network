import type { OrderStateChangedPayload } from '../orders/order-events.js';

/** Redis pub/sub channel that carries the order state changes (POS-03). */
export const POS_FEED_CHANNEL = 'pos:orders';

/** A message the handler publishes is dropped when older than this. */
export const POS_FEED_MAX_AGE_MS = 2 * 60_000;

/** Heartbeat interval of a stream, keeps proxies from closing an idle one. */
export const POS_FEED_PING_MS = 25_000;

/** A stream ends after this; the browser reconnects and is checked again. */
export const POS_FEED_MAX_LIFETIME_MS = 15 * 60_000;

/** Browser reconnect delay (`retry:` of the first event). */
export const POS_FEED_RETRY_MS = 3_000;

/** What a stream sends for an `order` event. */
export interface PosFeedMessage {
  number: string;
  event: string;
  previousState: string;
  state: string;
  shipmentMethod: 'pickup' | 'courier' | null;
  occurredAt: string;
}

export const toFeedMessage = (p: OrderStateChangedPayload): PosFeedMessage => ({
  number: p.number,
  event: p.event,
  previousState: p.previousState,
  state: p.state,
  shipmentMethod: p.shipmentMethod,
  occurredAt: p.occurredAt,
});
