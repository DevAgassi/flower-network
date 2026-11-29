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

| Method | Path               | Access                         | What                                                                                              |
| ------ | ------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------- |
| `POST` | `/orders`          | public, header `X-Cart-Token`  | place the cart → `201 { token, order }` (guest view); body `{ contact: { name, phone, email? } }` |
| `GET`  | `/orders/guest`    | public, header `X-Order-Token` | guest view: number, states, store, lines, adjustments, totals — **no contact data**               |
| `GET`  | `/orders`          | `orders:read`                  | cursor page of summaries, newest first; `?locationId`, `?state`                                   |
| `GET`  | `/orders/{number}` | `orders:read`                  | staff view: guest view + `channel`, `contact`, line `unitCost` / `cost`                           |

- `POST /orders`: `400` bad header or body; `404` unknown or expired cart with no order from it; `409` the cart is not ready, the message lists the cart and line issues (`location_required`, `insufficient_stock (<variantId>)`, …).
- The guest view leaves out the contact because status links get forwarded (to the recipient, in a chat).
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

Enums: `order_state` (all states of init.md §4.5.3), `order_payment_state`, `order_channel` (`online`, `pos`), `adjustment_source`. Orders and their rows are never deleted. Any order locks the network currency (`MoneySourceRegistry`, source `orders`).
