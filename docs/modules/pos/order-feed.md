---
title: Order feed
module: pos
kind: reference
audience: [developer]
---

# Order feed

The queue of online orders a store has to work on, and a live feed that tells an open `/pos` screen when the queue changed. The florist moves an order step by step: assembling, ready, handed to the courier, delivered. Overview: [POS module](README.md). Staff steps: [Work the order queue](guides/order-queue.md).

## Flow

```mermaid
sequenceDiagram
  participant F as Florist (/pos, tab Orders)
  participant A as Admin server
  participant API as API process (any)
  participant DB as PostgreSQL
  participant W as Outbox relay (worker or API)
  participant R as Redis

  F->>A: EventSource /api/pos/feed?store=<id>
  A->>API: GET /pos/locations/{id}/feed (Bearer from the session cookie)
  API->>R: SUBSCRIBE pos:orders (one connection per process)
  API-->>F: event: ready
  F->>A: refetch the queue
  API->>DB: BEGIN, OrderTransitions.changeState, outbox.add(orders.state-changed), COMMIT
  W->>DB: claim the message
  W->>R: PUBLISH pos:orders { locationId, number, state, ... }
  R-->>API: message
  API-->>F: event: order (only the streams of that store)
  F->>A: refetch the queue and the pickups
  F->>API: POST /orders/{number}/transitions { start_assembly | mark_ready | dispatch | complete }
```

## The event `orders.state-changed`

[`OrderTransitions.changeState`](../../../apps/api/src/orders/order-transitions.service.ts) adds an outbox message with topic `orders.state-changed` (constant `ORDER_STATE_CHANGED_TOPIC`, key: the order id) in the transaction of the change, after the `state_changes` row and the notifier. Every path that changes the state goes through `changeState` (placing an in-store order, an online payment through `recordPayment`, staff transitions, the POS handover, pickup expiry), so no change is missed.

Payload ([`order-events.ts`](../../../apps/api/src/orders/order-events.ts)): `orderId`, `number`, `locationId`, `channel`, `event`, `previousState`, `state`, `shipmentMethod` (`pickup`, `courier`, or null when the event touched no shipment), `occurredAt` (ISO timestamp).

Orders of channel `pos` (the `sell` event) publish nothing: a counter sale never waits in a queue, and the seed writes thousands of them.

`orders.state-changed` is online-only. A second message, `orders.sale-posted`, is added for every posted sale of both channels; the analytics rollup reads it, not the feed ([Analytics](../analytics/README.md#real-time-rollup)).

## Fan-out

1. The outbox handler [`PosFeedPublisher`](../../../apps/api/src/pos/pos-feed-publisher.service.ts) (`@OnOutboxMessage('orders.state-changed', { consumer: 'pos-feed' })`; the consumer name is permanent) publishes the payload to the Redis channel `pos:orders`.
2. A message older than 2 minutes when the handler sees it (a backlog after downtime) is acknowledged without publishing.
3. [`PosFeed`](../../../apps/api/src/pos/pos-feed.service.ts) keeps one Redis subscriber connection per API process (its own ioredis client with an `error` listener, opened on the first stream, closed on shutdown) and routes each message to the streams of its store.

**Why Redis.** In production the API runs with `OUTBOX_RELAY=off` and a worker publishes ([API and worker](../../apps/api.md)). The process that handles the outbox message is not the one that holds the browser streams, so the handler cannot write to a stream directly. Pub/sub reaches every API process; it stores nothing.

**The event is a hint, the REST queue is the truth.** The screen never builds its list from events: on each event it refetches the queue. A lost or repeated event costs one refetch at most, so the handler is idempotent by nature and writes nothing to the inbox.

## API

Tag `pos`, permission `pos:sell`, session only, `401` without a session. Both routes need an active store the user may access (`403` no access, `404` a warehouse or unknown id).

| Method | Path                                 | What                                                                                                                                                                                                  |
| ------ | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/pos/locations/{locationId}/orders` | query `state?` (`confirmed`, `assembling`, `in_delivery`; default all three), `limit?`, `cursor?` → cursor page of `PosQueueOrder`, oldest first (keyset on the order id); `400`, `401`, `403`, `404` |
| `GET`  | `/pos/locations/{locationId}/feed`   | `text/event-stream`: `ready`, `order` (data: `PosFeedEvent`), `ping`; `401`, `403`, `404`                                                                                                             |

`PosQueueOrder`: `number`, `state`, `shipmentMethod` (`pickup` / `courier`), `slotStart`, `slotEnd` (a courier order with a slot, else null), `paymentMethod`, `paymentState`, `contactName`, `recipientName` (null without a recipient), `isAnonymous`, `itemCount` (the number of order lines), `placedAt`.

The queue lists orders of channel `online` only, in the states `confirmed`, `assembling` and `in_delivery`. Counter sales and unpaid `placed` orders are not listed (an unpaid order is not the store's work until it is paid). The shipment data comes through `ShipmentsService`, not a join, as in the [pickup list](pickup-handover.md#api). Code: [`pos-queue.service.ts`](../../../apps/api/src/pos/pos-queue.service.ts), `OrdersService`.

`PosFeedEvent`: `number`, `event`, `previousState`, `state`, `shipmentMethod`, `occurredAt`.

### The stream

- `ready` once on connect (with `retry: 3000`): the screen refetches, it may have missed events while disconnected. The subscriber is connected before `ready`, so nothing is missed after it.
- `order` for each state change of an online order of the store.
- `ping` every 25 s, so proxies do not close an idle stream.
- The server ends each stream after 15 minutes. The browser reconnects and the guard checks the session again, so a signed-out user or one whose store access was removed stops receiving within 15 minutes.
- `ready` is sent again to every stream when the Redis subscriber reconnects: messages may have been lost meanwhile.
- On shutdown `PosFeed` completes all streams in `beforeApplicationShutdown`, before the HTTP server closes ([journal](journal.md)).

Metrics of the process, no labels ([Observability](../platform/observability.md#metrics)): gauge `pos_feed_streams` (open streams), counter `pos_feed_events_total` (events sent).

## Actions

The steps reuse `POST /orders/{number}/transitions` (`orders:fulfil`: owner, admin, florist; [Orders](../orders/order-states.md#ordertransitions)). There is no new mutation route. Events: `start_assembly` (confirmed to assembling), `mark_ready` (pickup: assembling to ready for pickup), `dispatch` (courier: assembling to in delivery; the stock is posted here), `complete` (courier: in delivery to completed). A pickup order that is ready is handed over in the Pickups tab ([Pickup handover](pickup-handover.md)).

## Admin

`/pos?store=<id>&tab=sale|pickups|orders`: a third tab **Orders**. It works without an open shift, no money is taken. Code: [`order-queue.tsx`](../../../apps/admin/src/components/pos/order-queue.tsx), [`queue.ts`](../../../apps/admin/src/pos/queue.ts), [`use-pos-feed.ts`](../../../apps/admin/src/pos/use-pos-feed.ts), [`use-pos-counts.ts`](../../../apps/admin/src/pos/use-pos-counts.ts), [`pos-orders.functions.ts`](../../../apps/admin/src/server/pos-orders.functions.ts).

- **Queue:** three groups, New (`confirmed`), Assembling, With courier (`in_delivery`). Each row shows the number, pickup or courier with the slot window, the buyer or recipient, the line count and the time placed. An overdue courier slot is marked.
- **Order card:** from `GET /orders/{number}`, with one button for the next step. A `409` reloads the card and the queue with a message: someone else moved the order, or the step failed because the stock is short.
- **Tab counts:** Orders shows the new orders, Pickups the ready ones.

### The proxy route

`GET /api/pos/feed?store=<id>` ([`api.pos.feed.ts`](../../../apps/admin/src/routes/api.pos.feed.ts)). `EventSource` cannot send a Bearer header and the session token lives in an HttpOnly cookie ([ADR-14](../../decisions/ADR-014-admin-app.md)), so the browser opens this route; the admin server reads the cookie, opens the API stream through `@flower/api-client` (`parseAs: 'stream'`) and pipes the body back. It aborts the upstream request when the browser goes away.

- No session cookie: `401`. A `store` that is not a UUID: `400`.
- The API answers `401`, `403` or `404`: the same status goes to the browser, and `EventSource` stops retrying.
- The API is down or answers `5xx`: the browser gets a stream that ends at once (`retry: 3000`). A non-200 status would make `EventSource` give up; a stream that ends makes it reconnect.

### The hook

`usePosFeed(storeId)` opens one `EventSource` per store and closes it on unmount or store change.

- On `ready` and on each `order` event it refetches the queue, the counts, the pickups and the open order card. The event itself is only a hint.
- An event whose new state is `confirmed` is a new order: it shows the notice "New order R…" for a few seconds on any tab.
- Status line "Live" / "Reconnecting…". The browser retries by itself; when the connection is closed for good (a refused status) the hook refetches and reopens after 10 s, doubling to 60 s. The refetch goes through server functions, which send a lost session to the login page.

## Decisions

- **Redis pub/sub from the outbox handler,** because the relay may run in another process. A direct in-process event would reach only the process that made the change.
- **SSE, not WebSocket.** The feed is one-way. SSE is plain HTTP, passes the global `AuthGuard`, reconnects by itself in the browser and needs no new library (Nest `@Sse()`).
- **Events are hints.** The REST queue is the truth; no event replay, no per-client state.
- **The queue is its own POS route,** like the pickup list: it returns what the counter needs per row.
- **No new mutation route.** Actions reuse the order transitions.
- **Streams live 15 minutes,** so the session and store access are checked again.

## Not done yet

- Cancelling an order from the counter (`orders:cancel` is owner and admin): it is done on the [orders screen](../orders/guides/orders-screen.md) (ADM-08).
- Sound or browser push alerts, a courier app with routes.
- Unpaid `placed` online orders in the queue.
- Re-ordering the queue by hand, assigning an order to a florist.
- WebSocket transport, events of other modules (stock, cash shifts).
- The seed places no online orders yet (PLT-21, [#196](https://github.com/DevAgassi/flower-network/issues/196)).
