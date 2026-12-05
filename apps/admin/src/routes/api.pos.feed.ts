import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { readSessionToken, requestApi } from '#/server/api';

const storeSchema = z.uuid();

const STREAM_HEADERS = {
  'content-type': 'text/event-stream',
  'cache-control': 'no-cache',
  // Keeps nginx-style proxies from buffering the stream.
  'x-accel-buffering': 'no',
};

/** Statuses the browser must see: it stops retrying on them. */
const PASS_THROUGH = new Set([401, 403, 404]);

/**
 * `EventSource` cannot send a Bearer header and the session token lives in an
 * HttpOnly cookie, so the browser opens this route and the server opens the API
 * stream with the token (POS-03). The upstream request is aborted when the
 * browser goes away. When the API is unreachable or answers 5xx the browser gets
 * a stream that ends at once, which `EventSource` answers by reconnecting (a
 * non-200 status would make it give up).
 */
export const Route = createFileRoute('/api/pos/feed')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const token = readSessionToken();
        if (!token) return new Response(null, { status: 401 });
        const store = storeSchema.safeParse(
          new URL(request.url).searchParams.get('store'),
        );
        if (!store.success) return new Response(null, { status: 400 });
        try {
          const { response } = await requestApi(token).GET(
            '/pos/locations/{locationId}/feed',
            {
              params: { path: { locationId: store.data } },
              parseAs: 'stream',
              signal: request.signal,
            },
          );
          if (response.ok && response.body) {
            return new Response(response.body, { headers: STREAM_HEADERS });
          }
          if (PASS_THROUGH.has(response.status)) {
            return new Response(null, { status: response.status });
          }
        } catch {
          // The browser went away, or the API is down: fall through.
        }
        return new Response('retry: 3000\n\n', { headers: STREAM_HEADERS });
      },
    },
  },
});
