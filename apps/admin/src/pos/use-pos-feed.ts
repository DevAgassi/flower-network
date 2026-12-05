import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isNewOrderEvent, parseFeedEvent } from './queue';

/** Query key prefixes the feed refreshes (the queue, its counts, the pickups). */
export const QUEUE_KEY = 'pos-queue';
export const QUEUE_COUNT_KEY = 'pos-queue-count';
export const PICKUPS_COUNT_KEY = 'pos-pickups-count';
const PICKUPS_KEY = 'pos-pickups';
/** The order card of the queue: another screen may have moved the order. */
export const QUEUE_ORDER_KEY = 'pos-queue-order';

/**
 * A closed connection (a refused status) waits before the next try, doubling
 * from the first delay up to the cap.
 */
const REOPEN_MS = 10_000;
const REOPEN_MAX_MS = 60_000;
/** How long the "new order" notice stays. */
const NOTICE_MS = 8_000;

export type FeedStatus = 'live' | 'reconnecting';

/**
 * Follows the live feed of a store (POS-03): every `ready` and `order` event
 * refetches the queue and the pickups of that store; the event itself is only a
 * hint. Exposes the connection status and the number of the latest new order
 * for a short notice. Closes on unmount or store change; StrictMode's
 * double effect opens and closes one extra connection, nothing more.
 */
export function usePosFeed(storeId: string): {
  status: FeedStatus;
  newOrder: string | null;
} {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<FeedStatus>('reconnecting');
  const [newOrder, setNewOrder] = useState<string | null>(null);

  useEffect(() => {
    let source: EventSource | undefined;
    let reopen: ReturnType<typeof setTimeout> | undefined;
    let hide: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    let delay = REOPEN_MS;

    const refresh = () => {
      for (const key of [
        QUEUE_KEY,
        QUEUE_COUNT_KEY,
        PICKUPS_KEY,
        PICKUPS_COUNT_KEY,
      ]) {
        void queryClient.invalidateQueries({ queryKey: [key, storeId] });
      }
      void queryClient.invalidateQueries({ queryKey: [QUEUE_ORDER_KEY] });
    };

    const connect = () => {
      const next = new EventSource(
        `/api/pos/feed?store=${encodeURIComponent(storeId)}`,
      );
      source = next;
      next.addEventListener('ready', () => {
        setStatus('live');
        delay = REOPEN_MS;
        // Events may have been missed while disconnected.
        refresh();
      });
      next.addEventListener('order', (message) => {
        refresh();
        const event = parseFeedEvent((message as MessageEvent).data);
        if (event && isNewOrderEvent(event)) {
          setNewOrder(event.number);
          clearTimeout(hide);
          hide = setTimeout(() => setNewOrder(null), NOTICE_MS);
        }
      });
      next.onerror = () => {
        setStatus('reconnecting');
        // The browser retries by itself unless the server refused the stream.
        if (next.readyState === EventSource.CLOSED && !closed) {
          // A refused stream may mean the session ended: the refetch goes
          // through the server functions, which send a 401 to the login page.
          refresh();
          reopen = setTimeout(connect, delay);
          delay = Math.min(delay * 2, REOPEN_MAX_MS);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      clearTimeout(reopen);
      clearTimeout(hide);
      source?.close();
    };
  }, [queryClient, storeId]);

  return { status, newOrder };
}
