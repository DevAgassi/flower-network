---
title: Orders
module: orders
kind: reference
audience: [developer]
---

# Orders

How an order is placed from a cart, identified, stored and read. Overview: [Orders module](README.md).

## Identity

| Field    | Form                       | Who sees it                    | Why                                                                                                                  |
| -------- | -------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `number` | `R` + 9 random digits      | customer and staff             | Random, not a sequence like `GR-<n>`: a sequential number shown to customers would reveal the network's order volume |
| `token`  | 32 random bytes, base64url | the guest (link to status)     | Sent in the `X-Order-Token` header, never in an API URL                                                              |
| `id`     | UUIDv7                     | nobody (internal, list cursor) | —                                                                                                                    |

The number is generated in the app and inserted with `ON CONFLICT (number) DO NOTHING`; a collision (1 in 10⁹ per existing order) retries with a new number, at most 5 times, without aborting the transaction.

The token is **stored as is**, unlike the cart token (SHA-256 only). Notifications (NTF-02) put the status link into every message, so the value must be recoverable; and the token only grants reading the row it is stored in, so a database reader learns nothing more from it.

## Endpoints

Tag `orders`.

| Method | Path                           | Access                         | What                                                                                              |
| ------ | ------------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------- |
| `POST` | `/orders`                      | public, header `X-Cart-Token`  | place the cart → `201 { token, order }` (guest view); body `{ contact: { name, phone, email? } }` |
| `GET`  | `/orders/guest`                | public, header `X-Order-Token` | guest view: number, states, store, lines, adjustments, totals — **no contact data**               |
| `GET`  | `/orders`                      | `orders:read`                  | cursor page of summaries, newest first; `?locationId`, `?state`                                   |
| `GET`  | `/orders/{number}`             | `orders:read`                  | staff view: guest view + `channel`, `contact`, line `unitCost` / `cost`                           |
| `POST` | `/orders/{number}/transitions` | `orders:fulfil`                | body `{ event }`: `confirm`, `start_assembly`, `mark_ready`, `dispatch`, `complete` → staff view  |
| `POST` | `/orders/{number}/cancel`      | `orders:cancel`                | cancel → staff view                                                                               |

- `POST /orders`: `400` bad header or body; `404` unknown or expired cart with no order from it; `409` the cart is not ready, the message lists the cart and line issues (`location_required`, `insufficient_stock (<variantId>)`, …).
- The guest view leaves out the contact because status links get forwarded (to the recipient, in a chat).
- Transitions and cancel: `403` outside the user's locations, `404` unknown number, `409` the event is not allowed from the current [state](#states) (also the loser of two concurrent calls).
- Staff reads: a florist sees only their locations (`403` for another location's order or `?locationId`); `unitCost` / `cost` are `null` without `inventory:costs`, and until the sale is posted.

## Placing an order

`OrdersService.placeFromCart(cartToken, contact)`, one `db.transaction()`:

1. `CartService.checkout(token, tx)` locks the cart and checks it again (visibility, prices, availability read in `tx`).
2. `CatalogService.variantSummaries(ids, tx)` gives the name and SKU to [snapshot](#snapshot).
3. Insert `orders` (`channel = online`, `state = placed`, `payment_state = pending`, `location_id` = the cart's store), `order_items`, `order_adjustments`.
4. `CartService.complete(cartId, tx)` deletes the cart.

ORD-03 adds the stock reservation to the same transaction.

### Idempotency

The cart token is the idempotency key (rule §8.7): one cart becomes at most one order. The order keeps the cart token's SHA-256 in `cart_token_hash` (partial unique index). When `checkout` answers `404`, the service looks for an order with that hash and returns it — same `token`, same body, `201`:

- a retry after a lost response finds the cart deleted and the order present;
- two concurrent submits serialize on the cart's row lock (`FOR UPDATE`); the second one wakes up to a deleted cart and, in a new statement under READ COMMITTED, sees the first one's committed order.

## States

Two independent state columns, each with its own machine in [`order-state-machine.ts`](../../../apps/api/src/orders/order-state-machine.ts): a table of **events**, each with the states it may start from and the state it leads to. The tables are data; `nextOrderState` / `nextPaymentState` answer "what does this event do to this state" (the next state, or `null` when not allowed).

### Fulfilment (`state`)

```mermaid
stateDiagram-v2
  [*] --> placed
  placed --> confirmed: confirm
  confirmed --> assembling: start_assembly
  assembling --> ready_for_pickup: mark_ready
  assembling --> in_delivery: dispatch
  ready_for_pickup --> completed: complete
  in_delivery --> completed: complete
  ready_for_pickup --> pickup_expired: expire_pickup
  placed --> cancelled: cancel
  confirmed --> cancelled: cancel
  assembling --> cancelled: cancel
  ready_for_pickup --> cancelled: cancel
```

| Event            | From                                                    | To                 | Who                    |
| ---------------- | ------------------------------------------------------- | ------------------ | ---------------------- |
| `confirm`        | `placed`                                                | `confirmed`        | staff, `orders:fulfil` |
| `start_assembly` | `confirmed`                                             | `assembling`       | staff, `orders:fulfil` |
| `mark_ready`     | `assembling`                                            | `ready_for_pickup` | staff, `orders:fulfil` |
| `dispatch`       | `assembling`                                            | `in_delivery`      | staff, `orders:fulfil` |
| `complete`       | `ready_for_pickup`, `in_delivery`                       | `completed`        | staff, `orders:fulfil` |
| `cancel`         | `placed`, `confirmed`, `assembling`, `ready_for_pickup` | `cancelled`        | staff, `orders:cancel` |
| `expire_pickup`  | `ready_for_pickup`                                      | `pickup_expired`   | system (ORD-03 worker) |

- `completed`, `cancelled`, `pickup_expired` are terminal.
- An order with the courier is not cancelled: a failed delivery is a return (ORD-04).
- **`confirm` is manual for now.** init.md wants an online-paid order confirmed only after `payment_state = paid` and a pay-on-pickup order at once. Orders have no payment method until PAY-01 and no online payment exists, so every order is effectively pay-on-pickup and the shop confirms it. PAY-01 adds the method, the guard and the automatic confirm.
- **`mark_ready` and `dispatch` are both allowed from `assembling`.** Pickup or courier is the shipment's method (FUL-01), which adds the guard.

### Payment (`payment_state`)

| Event              | From                         | To                   |
| ------------------ | ---------------------------- | -------------------- |
| `pay`              | `pending`, `failed`          | `paid`               |
| `fail`             | `pending`                    | `failed`             |
| `refund`           | `paid`, `partially_refunded` | `refunded`           |
| `refund_partially` | `paid`, `partially_refunded` | `partially_refunded` |

System only: payments (PAY-01/PAY-02) and the POS handover (POS-05) drive it. No endpoint changes it — a payment state without a payment record would be a lie.

### Shipment (`shipment_state`)

Not yet: it arrives with shipments (FUL-01), together with its machine on the same engine and the way a shipment transition moves `state` (ready → `ready_for_pickup`, handed to the courier → `in_delivery`). With one shipment per order (ADR-2) these are shipment design, and nothing could drive the column before.

### `OrderTransitions`

[`order-transitions.service.ts`](../../../apps/api/src/orders/order-transitions.service.ts), exported from `OrdersModule`, is the only writer of `state` and `payment_state` after placement (rule §8.8). `changeState(tx, orderId, event, actor)` / `changePaymentState(…)` run in the **caller's** transaction, so a transition commits with its consequences (reservation release, payment record):

1. `SELECT … FOR UPDATE` the order: concurrent transitions of one order serialize, the second sees the first one's result.
2. Ask the machine; not allowed → `409 Cannot apply <event> to an order that is <state>`.
3. `UPDATE` the column, return the row.

`actor` is the staff user id, `null` for the system. Step 3 is where the history row (ORD-05, `state_changes`) and the outbox event (NTF-02, POS-03) go. No event is published yet: there is no consumer.

**Why lock, then decide in TypeScript**, not one `UPDATE … WHERE state IN (…)`: guards that read other fields (payment method, shipment method) arrive with PAY-01 / FUL-01 and stay unit-testable. **Why no library** (XState …): seven and four rows, no nesting or timers.

## Snapshot

`buildOrderRows({ quote, summaries, contact })` is pure:

- per line: `product_name`, `sku` (from the catalog now), `qty`, `unit_price`, `amount`, `adjustment_total`, `total` (from the quote's line breakdown);
- per adjustment: `source_type`, `source_id`, `label` and the **applied** `amount` (after clamping), bound to its line or to the order;
- order totals: `item_total`, `adjustment_total`, `promo_total`, `shipment_total`, `total` straight from the quote.

It throws on what an order cannot hold (a caller bug): an unpriced line, a missing variant summary, a shipment-level adjustment before shipments exist.

**Cost.** Cost is FIFO over stock batches: known only when the sale consumes them. `unit_cost` and `cost` stay `null` at placement and are set when the sale movement is posted (ORD-03 / completion), like `write_off_items.cost`.

## Tables

| Table               | Key columns                                                                                                                                                            | Constraints                                                                                                            |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `orders`            | `number`, `token`, `channel`, `location_id`, `state`, `payment_state`, `contact_*`, totals, `payment_total` (default 0), `cart_token_hash?`, `*_metadata`, `placed_at` | unique `number`, `token`, `cart_token_hash`; `total = item_total + shipment_total + adjustment_total`, signs of totals |
| `order_items`       | `order_id`, `variant_id`, `product_name`, `sku`, `qty`, `unit_price`, `amount`, `adjustment_total`, `total`, `unit_cost?`, `cost?`                                     | `amount = unit_price × qty`, `total = amount + adjustment_total ≥ 0`, cost pair both null or both set                  |
| `order_adjustments` | `order_id`, `order_item_id?` (null = order level), `source_type`, `source_id?`, `label`, `amount`                                                                      | `shipping` rejected until FUL-01 adds `shipment_id`; a `promotion` is `≤ 0`                                            |

Enums: `order_state` (all states of init.md §4.5.3, see [States](#states)), `order_payment_state`, `order_channel` (`online`, `pos`), `adjustment_source`. Orders and their rows are never deleted. Any order locks the network currency (`MoneySourceRegistry`, source `orders`).
