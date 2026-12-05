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

The token is **stored as is**, unlike the cart token (SHA-256 only). Notifications ([NTF-02](../notifications/README.md#order-emails)) put the status link into every message, so the value must be recoverable; and the token only grants reading the row it is stored in, so a database reader learns nothing more from it.

## Endpoints

Tag `orders`.

| Method | Path                           | Access                                                     | What                                                                                                                                                                                         |
| ------ | ------------------------------ | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/orders`                      | public, header `X-Cart-Token`, optional `X-Customer-Token` | place the cart → `201 { token, order }` (guest view); body `{ contact: { name, phone, email? }, shipment, paymentMethod, locale? }`                                                          |
| `GET`  | `/orders/guest`                | public, header `X-Order-Token`                             | guest view: number, states, `paymentMethod`, `paymentExpiresAt`, store, `pickupExpiresAt`, lines, adjustments, totals, `shipment: { method, state, cost }` — **no contact data, no address** |
| `GET`  | `/orders/mine`                 | customer, header `X-Customer-Token`                        | the signed-in customer's [orders](#orders-of-a-customer), cursor page, newest first                                                                                                          |
| `GET`  | `/orders`                      | `orders:read`                                              | cursor page of summaries (with `shipmentState`), newest first; `?locationId`, `?state`                                                                                                       |
| `GET`  | `/orders/{number}`             | `orders:read`                                              | staff view: guest view (with `pickupExpiresAt`) + `channel`, `contact`, line `unitCost` / `cost`, `shipment: { method, state, address, cost, latitude, longitude, distanceM }`               |
| `POST` | `/orders/{number}/transitions` | `orders:fulfil`                                            | body `{ event }`: `confirm`, `start_assembly`, `mark_ready`, `dispatch`, `complete` → staff view                                                                                             |
| `GET`  | `/orders/{number}/history`     | `orders:read`                                              | [state history](#state-history) of the order, its payments and its shipment, oldest first                                                                                                    |
| `POST` | `/orders/{number}/cancel`      | `orders:cancel`                                            | cancel → staff view                                                                                                                                                                          |

- `shipment` is `{ method: 'pickup' }` or `{ method: 'courier', address, latitude, longitude }` (address 1–500 characters, trimmed; the point is where the courier goes); see [Shipments](../fulfillment/shipments.md#placing). The delivery cost is part of `shipmentTotal` and `total`; see [Delivery zones](../fulfillment/delivery-zones.md#delivery-cost-in-the-order).
- `POST /orders`: `400` bad header or body (including a missing or invalid `shipment`, a missing `paymentMethod`, or `in_store` with a courier shipment); `404` unknown or expired cart with no order from it; `409` the cart is not ready, the message lists the cart and line issues (`location_required`, `insufficient_stock (<variantId>)`, …), or `paymentMethod` is `online` while no payment provider can take it (none enabled or none accepting the network currency; `OnlinePaymentGate`), or the chosen delivery is refused (the store does not deliver, the address is outside the zones, the goods total is below the zone's minimum); nothing is written and the cart is kept.
- `locale` is optional and must be one of the supported locales (`LOCALES`, exact tag), else `400 Unsupported locale`. It is stored in `orders.locale` and returned as `locale` by the guest and the staff view. The storefront checkout sends its route locale.
- `POST /orders` with a valid `X-Customer-Token` sets `orders.customer_id`. A missing, invalid or ended token places a guest order and never fails the request ([Customers](../customers/README.md#orders-linking)).
- The guest view leaves out the contact because status links get forwarded (to the recipient, in a chat).
- Transitions and cancel: `403` outside the user's locations, `404` unknown number, `409` the event is not allowed from the current [state](#states) (also the loser of two concurrent calls) or not for the shipment's method (`dispatch` on a pickup order, `mark_ready` on a courier order); `complete` of an unpaid order is `409` code `payment_required`.
- `GET /orders/{number}/history` answers like `GET /orders/{number}`: `401` without a session, `403` without `orders:read` or for another store's order, `404` unknown number.
- Staff reads: a florist sees only their locations (`403` for another location's order or `?locationId`); `unitCost` / `cost` are `null` without `inventory:costs`, and until the sale is posted.

## Orders of a customer

IAM-03 ([#67](https://github.com/DevAgassi/flower-network/issues/67)). `GET /orders/mine` (route declared before `/orders/{number}`) is open to a signed-in [customer](../customers/README.md), not to staff; `401` without a valid `X-Customer-Token`. Query: `limit` (1-50, default 50) and `cursor` (the `nextCursor` of the previous page).

- **Which orders:** `customer_id` is the customer, **or** `customer_id` is null and `lower(contact_email)` equals the customer's email. The email is verified by the sign-in link, so guest orders placed before the account existed show up, and another customer's orders never do. The id and email come from the guard; the orders module reads only its own table.
- **Item:** `number`, `token` (opens the [status page](../storefront/README.md#order-status-page)), `state`, `paymentState`, `method`, `locationId`, `total`, `placedAt`. No store name or currency: the guest view has none either. `method` comes from `ShipmentsService.methodsForOrders`; orders never read `shipments`.
- **Order:** newest first (`id` descending, UUIDv7), cursor page.
- **After account deletion** the foreign key sets `customer_id` to null; the orders stay and are reachable by their token.

## Placing an order

`OrdersService.placeFromCart(cartToken, contact)`, one `db.transaction()`:

1. `CartService.checkout(token, tx)` locks the cart and checks it again (visibility, prices, availability read in `tx`).
2. `CatalogService.variantSummaries(ids, tx)` gives the name and SKU to [snapshot](#snapshot).
3. With a coupon on the cart, `Promotions.evaluateForCheckout` locks the promotion and the quote gets `promotion` adjustments ([Promotions](../pricing/promotions.md)). `DeliveryZonesService.options(tx, …)` computes the shipping options from the cart's goods total after discounts; the chosen method unavailable → `409`. A courier cost above 0 is added as a `shipping` adjustment (`Delivery`, targeting the shipment) through `PriceCalculator.calculate`, so the totals include it.
4. Insert, in this order: `orders` (`channel = online`, `state = placed`, `payment_state = pending`, `shipment_state = pending`, `payment_method` from the body, `payment_expires_at` = `placed_at` + 15 minutes for `online` and null for `in_store`, `location_id` = the cart's store), `order_items`, the [shipment](../fulfillment/shipments.md) with its rates (`ShipmentsService.create(tx, …)`, from the body's `shipment`, the cart's store, `pending`), then `order_adjustments` (the shipping one gets `shipment_id` and `source_id` = the selected rate id).
   A code that gave nothing is not redeemed. After the rows are written, `Promotions.redeem` stores the redemption of the order (free-shipping discount is a `promotion` adjustment on the shipment, added once the delivery cost is known).
5. `CartService.complete(cartId, tx)` deletes the cart.

`StockReservations.reserve` runs after the items are inserted, in the same transaction, for the order's store: `made_to_order` kits reserve their components. Short stock → `409`, nothing is written ([Reservations](../inventory/reservations.md)).

An `in_store` order is confirmed in the same transaction (`confirm`, system actor): there is nothing to wait for, the customer pays at the counter when collecting ([Pickup handover](../pos/pickup-handover.md), POS-05). An `online` order stays `placed` until it is paid, see [Payment expiry](#payment-expiry). Payments: [Payments](../payments/payments.md).

### Idempotency

The cart token is the idempotency key (rule §8.7): one cart becomes at most one order. The order keeps the cart token's SHA-256 in `cart_token_hash` (partial unique index). When `checkout` answers `404`, the service looks for an order with that hash and returns it — same `token`, same body, `201`:

- a retry after a lost response finds the cart deleted and the order present;
- two concurrent submits serialize on the cart's row lock (`FOR UPDATE`); the second one wakes up to a deleted cart and, in a new statement under READ COMMITTED, sees the first one's committed order.

## Counter sales (`pos`)

[`OrdersService.createPosSale(tx, { locationId, lines, key })`](../../../apps/api/src/orders/orders.service.ts) writes a counter sale in the caller's transaction (POS-01, [Quick sale](../pos/quick-sale.md)): an order of `channel = pos`, `payment_method = in_store`, `locale`, `customer_id` and `cart_token_hash` null, no payment deadline, `pos_sale_key` = the idempotency key, with its items (snapshot like any order; a custom bouquet is a line of kind `custom_bouquet`, see [Line kinds](#line-kinds-and-components)), the stock reserved and a pickup shipment at the store with its free pickup rate selected. `404` when the location is not an active store; `409` naming the variants that are not sold at the storefront or have no price, or `insufficient_stock` from the reservation. No adjustments. `findPosSale(tx, key)` returns the sale made with a key.

- **No contact:** `contact_name` and `contact_phone` are nullable, only for `pos` (CHECK `orders_contact`). Staff views return `contact: null` for such an order.
- **`pos_sale_key`** (`uuid`): set exactly for channel `pos` (CHECK `orders_pos_sale_key`), unique (`orders_pos_sale_key_unique`).
- The caller then pays the order ([`recordCounterPayment`](../payments/payments.md#counter-payments)) and applies the event `sell`; the result is `completed` / `paid` / shipment `delivered`.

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
| `expire_pickup`  | `ready_for_pickup`                                      | `pickup_expired`   | system (PickupExpiry)  |
| `sell`           | `placed`                                                | `completed`        | system (POS sale)      |

- `completed`, `cancelled`, `pickup_expired` are terminal.
- **`sell` is for the `pos` channel only** (POS-01): a counter sale goes `placed` to `completed` at once. It is not a staff event (not in `STAFF_ORDER_EVENTS`) and the notifier sends nothing for it. Guard: the order must be of channel `pos` and `paid`, else `409`. See [Counter sales](#counter-sales-pos).
- **`complete` needs a paid order** (POS-05): `OrderTransitions` refuses it while `payment_state` is not `paid` with `409` code `payment_required`, for every caller. An `in_store` pickup order is paid at the counter by the [handover](../pos/pickup-handover.md); courier orders are paid online before they are confirmed.
- An order with the courier is not cancelled: a failed delivery is a return (ORD-04).
- **`confirm` is guarded and normally automatic** (PAY-01). The guard: an `online` order that is not `paid` cannot be confirmed (`409`, also for staff). The automatic confirm: an `in_store` order at placement, an `online` order when it is paid (`OrderTransitions.recordPayment`). Staff `confirm` stays for an order that is still `placed` and allowed by the guard.
- **`mark_ready` and `dispatch` are both allowed from `assembling` by the order machine.** The shipment's method is the guard: `mark_ready` only for pickup, `dispatch` only for courier (`409` otherwise, see [`OrderTransitions`](#ordertransitions)).

### Payment (`payment_state`)

| Event              | From                         | To                   |
| ------------------ | ---------------------------- | -------------------- |
| `pay`              | `pending`, `failed`          | `paid`               |
| `fail`             | `pending`                    | `failed`             |
| `refund`           | `paid`, `partially_refunded` | `refunded`           |
| `refund_partially` | `paid`, `partially_refunded` | `partially_refunded` |

System only: payments ([PAY-01](../payments/payments.md), PAY-02) and the POS handover (POS-05) drive it. No endpoint changes it — a payment state without a payment record would be a lie.

### Shipment (`shipment_state`)

`orders.shipment_state` (enum `order_shipment_state`: `pending`, `ready`, `shipped`, `delivered`, `cancelled`) is the order-level summary of its shipments, like Spree's `order.shipment_state`. With one shipment it equals the shipment's state; split shipments would add values such as `partial`. Only `OrderTransitions` writes it.

The machine lives with the shipment, in [Fulfillment](../fulfillment/shipments.md#states). Order events drive it, not the other way round: `SHIPMENT_EVENT_OF` in `order-state-machine.ts` maps `mark_ready` to `ready`, `dispatch` to `ship`, `complete` to `deliver`, `cancel` and `expire_pickup` to `cancel`, `sell` to `hand_over`; `confirm` and `start_assembly` touch no shipment. See [how order events drive the shipment](../fulfillment/shipments.md#how-order-events-drive-the-shipment).

### `OrderTransitions`

[`order-transitions.service.ts`](../../../apps/api/src/orders/order-transitions.service.ts), exported from `OrdersModule`, is the only writer of `state`, `payment_state` and `shipment_state` after placement; the amounts belong to [`OrderUpdater`](#orderupdater) (rule §8.8). `changeState(tx, orderId, event, actor)` / `changePaymentState(…)` run in the **caller's** transaction, so a transition commits with its consequences (stock reservation, payment record):

1. `SELECT … FOR UPDATE` the order: concurrent transitions of one order serialize, the second sees the first one's result.
2. Ask the machine; not allowed → `409 Cannot apply <event> to an order that is <state>`. `complete` of an order that is not `paid` → `409` code `payment_required` (POS-05).
3. `changeState` only: apply the mapped shipment event with `ShipmentsService.apply` (locks the shipment row). Refused → `409 Cannot apply dispatch to a pickup order` / `Cannot apply mark_ready to a courier order`, nothing is written.
4. `UPDATE` `state` and `shipment_state` together (or `payment_state`), return the row. `mark_ready` also sets `pickup_expires_at` = now + the store's `pickup_hold_hours`.
5. Stock consequences, in the same transaction ([Reservations](../inventory/reservations.md)):
   - `cancel` and `expire_pickup` release the order's reservations and its promotion redemption (`Promotions.release`, [Promotions](../pricing/promotions.md#redemption-and-release));
   - `sell` consumes the reservations with movement type `sale_pos` (FIFO) and fills the line costs, like `complete` does with `sale_online`; `OrderTransitions` refuses it unless the order is of channel `pos` and `paid` (`409`);
   - the goods leaving the store post the sale: `complete` of a pickup order and `dispatch` of a courier order consume the reservations (`sale_online`, FIFO) and fill `order_items.cost` and `unit_cost` (the cost divided by `qty`, rounded half up). `complete` of a courier order posts nothing. Short physical stock → `409`, the transition is not applied.

`actor` is the staff user id, `null` for the system. Step 4 also writes the [history](#state-history) rows (ORD-05) in the same transaction; after it, step 6 calls [`OrderNotifier`](#customer-emails) in the same transaction. The same transaction adds the outbox message `orders.state-changed` (key: the order id; not for channel `pos`) with the order, the event, both states and the shipment method; the POS order feed reads it: [Order feed](../pos/order-feed.md#the-event-ordersstate-changed).

Payments reach the order only through three more methods (PAY-01), all in the caller's transaction:

- `recordPayment(tx, orderId, actor)`: the payment must already be stored as `completed` in the caller's transaction. It calls [`OrderUpdater.update`](#orderupdater), which sets `payment_total` to the sum of completed payments. Once `payment_total >= total` it applies `pay` (an already `paid` order keeps its state), clears `payment_expires_at`, and confirms an `online` order that is still `placed`. Overpayment is logged. In a terminal state (`completed`, `cancelled`, `pickup_expired`) the money is still recorded and a warning says a refund is needed (PAY-03).
- `recordPaymentFailure(tx, orderId)`: applies `fail` (`pending` → `failed`); an order already `failed` or paid is left as it is.
- `lockAwaitingPayment(tx, token, now)`: locks the guest's order for starting a payment and returns the outstanding amount (`total - payment_total`) and the deadline. `404` unknown token; `409` the order is paid in the store, its payment is not `pending` or `failed`, it is not `placed`, or the deadline has passed.

**Why lock, then decide in TypeScript**, not one `UPDATE … WHERE state IN (…)`: guards that read other fields (the shipment method, the payment method and state) stay unit-testable. **Why no library** (XState …): seven and four rows, no nesting or timers.

### Customer emails

[`OrderNotifier`](../../../apps/api/src/orders/order-notifier.service.ts) (NTF-02) is called by `changeState` right after the `state_changes` row, in the same transaction. It enqueues an email to `orders.contact_email` through [Notifications](../notifications/README.md#order-emails); an order without an email gets nothing. Events and templates are listed in the [trigger table](../notifications/README.md#order-emails). The mail's language and link use `orders.locale`; null means the network default locale (settings, then `DEFAULT_LOCALE`). A failed validation (`InvalidNotificationError`) is logged (order number and template, no address) and never blocks the transition; any other error propagates and rolls the transition back.

## `OrderUpdater`

[`order-updater.service.ts`](../../../apps/api/src/orders/order-updater.service.ts), exported from `OrdersModule`, is the only writer of the order's amounts after placement (ORD-06, [#86](https://github.com/DevAgassi/flower-network/issues/86), rule §8.8, init.md §4.5.5), as `OrderTransitions` is the only writer of the states. Placement still writes the initial totals from the checkout quote.

`update(tx, orderId)` runs in the caller's transaction, under the order's row lock (`404` for an unknown order):

1. Read the order's items and adjustments (both by `id`, which is the order the adjustments were applied in).
2. `recalculateOrder` ([`order-totals.ts`](../../../apps/api/src/orders/order-totals.ts), pure) feeds `calculatePrice` with the snapshot `unit_price` of each item (never the current catalog price) and each adjustment's `requested_amount`. A discount clamped earlier grows back when its base grows.
3. Write only what changed: item `amount`, `adjustment_total`, `total`; adjustment applied `amount`; the order's `item_total`, `adjustment_total`, `promo_total`, `shipment_total`, `total` and `payment_total`. Nothing changed → no `UPDATE` of the order.
4. `payment_total` = sum of the order's completed payments, read through `OrderPaymentTotals` ([`order-payment-totals.ts`](../../../apps/api/src/orders/order-payment-totals.ts)). Orders may not query `payments` and `payments` imports `orders`, so `PaymentsService` registers the reader at start-up (the pattern of `OnlinePaymentGate`); nothing registered throws.

It is idempotent and never touches the states. `OrderTransitions` depends on it (`recordPayment` calls it), not the other way round. Because the stored amounts can always be recomputed from the rows, `pnpm db:verify` checks `order_totals_match_rows` ([Seed data](../platform/seed-data.md)).

Not done: a staff endpoint that adds a discount or a charge to a placed order (no roadmap feature yet; it will call `OrderUpdater`), and the payment state when a total changes after payment (PAY-03).

## State history

Every change of `orders.state`, `orders.payment_state`, `payments.state` and `shipments.state` writes one row to `state_changes` (ORD-05, [#85](https://github.com/DevAgassi/flower-network/issues/85), init.md §4.1), in the transaction of the change. A refused transition writes nothing. The code is the small module [`state-changes/`](../../../apps/api/src/state-changes/): its docs live here because `state-changes` is not a roadmap module and the history is read through the order.

| Column                         | Meaning                                                                       |
| ------------------------------ | ----------------------------------------------------------------------------- |
| `id`                           | UUIDv7; the timeline sorts by it                                              |
| `order_id`                     | FK to `orders`, `on delete cascade`: the order the entity belongs to          |
| `entity_type`                  | enum `state_change_entity`: `order`, `payment`, `shipment` (`return`: ORD-04) |
| `entity_id`                    | id of the order, payment or shipment (no FK: polymorphic)                     |
| `field`                        | `state` or `payment_state` (the latter only for `order`)                      |
| `previous_state`, `next_state` | text; `previous_state` is `null` when the entity was created in `next_state`  |
| `event`                        | the machine event (`confirm`, `cancel`, `pay`, `ship` …); `null` at creation  |
| `user_id`                      | FK to `users`: the staff member; `null` = the system or a webhook             |
| `created_at`                   | `timestamptz`                                                                 |

Index `(order_id, id)`. `StateChanges.record(tx, change)` inserts one row in the caller's transaction; `forOrder(db, orderId)` reads the order's rows by `id`. `StateChangesModule` exports the service; it sits below `orders`, `payments` and `fulfillment`, so all three can write.

### Writers

| Writer                                                        | Rows                                                                                                                                                   |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `OrdersService` placement                                     | `order/state` `null → placed`, `order/payment_state` `null → pending`                                                                                  |
| `OrderTransitions.changeState`                                | `order/state` with the event and actor (the in-store auto `confirm` and both expiry sweeps too, actor `null`)                                          |
| `changePaymentState`, `recordPayment`, `recordPaymentFailure` | `order/payment_state` with the caller's actor (`pay` from a settled payment: `null`); `fail` always `null`                                             |
| `ShipmentsService.create` / `apply`                           | `shipment/state` `null → pending`; then the shipment event (`ready`, `ship`, `deliver`, `cancel`) with the actor passed down from the order transition |
| `PaymentsService` start / `settleIn`                          | `payment/state` `null → pending`; then the outcome (`completed` or `failed`) as the event, actor `null`                                                |

`ShipmentsService.apply` is written before the order row in one transition, so in one transaction the shipment row comes first. `orders.shipment_state` gets no rows: it summarises the shipment, whose rows are its history.

### Reading

`GET /orders/{number}/history` returns `{ items: [{ id, entityType, entityId, field, event, previousState, nextState, actor: { id, name } | null, createdAt }] }`, oldest first by `id`. It is not paginated: one order has a bounded handful of transitions. Actor names come from `UsersService.namesByIds`, so a florist without `staff:read` still sees who acted.

### Backfill and invariants

Migration `0030_state_changes.sql` writes one creation row per existing order (`state` and `payment_state`), payment and shipment. PostgreSQL 17 has no `uuidv7()`, so a temporary SQL function builds v7-shaped ids from the entity's creation time; they sort before every later row ([journal](journal.md)). The backfill rows have `created_at` = the migration time.

`pnpm db:verify` checks `state_changes_match_current` (every entity has history and its latest `next_state` equals the current column) and `state_changes_chain_continuous` (the first row of each `(entity_type, entity_id, field)` has `previous_state` null, each next row continues the previous one); see [Seed data](../platform/seed-data.md).

### Decisions (ORD-05)

| Decision                                      | Why                                                                                     |
| --------------------------------------------- | --------------------------------------------------------------------------------------- |
| One table for all entities, in a small module | init.md §4.1; `fulfillment` cannot import `orders`, so the writer lives below both      |
| `order_id` on every row                       | the timeline (order, payments, shipment) is one read; `orders` may not query `payments` |
| `field` column                                | the order has two machines (`state`, `payment_state`)                                   |
| Creation rows (`previous_state` null)         | the timeline starts at placement; the chain invariant becomes checkable                 |
| Text states, enum entity type                 | states come from four different enums                                                   |
| No pagination                                 | bounded per order                                                                       |
| Backfill instead of tolerant invariants       | no entity without history, the invariants stay strict                                   |

Not done: an admin screen for the history (proposed ADM-08), the `return` entity (ORD-04), a reason text, a customer actor (IAM-03).

## Pickup expiry

A ready pickup order waits for the customer for the store's `pickup_hold_hours` ([Stores](../locations/locations.md), default 24, 1–168). The clock starts at `mark_ready`: `orders.pickup_expires_at`.

[`PickupExpiry`](../../../apps/api/src/orders/pickup-expiry.service.ts) is a cron job (`@nestjs/schedule`, every minute, name `order-pickup-expiry`) that runs where `OUTBOX_RELAY` is not `off`, like the cart cleanup:

1. Read up to 100 orders in `ready_for_pickup` with `pickup_expires_at <= now`, oldest first (partial index `orders_pickup_expiry`); repeat while a full batch was expired.
2. Each order in its own transaction: `SELECT … FOR UPDATE SKIP LOCKED` (an order a staff member is changing is left for the next run), then `OrderTransitions.changeState(tx, id, 'expire_pickup', null)`: state `pickup_expired`, the shipment cancelled, the reservations released.
3. An order that fails is logged (`warn`) and skipped; the others go on.

**Why a cron sweep over a DB deadline** and not BullMQ delayed jobs: the deadline is a column, so a Redis loss, a missed minute or a changed `pickup_hold_hours` cannot lose or strand an expiry; it only delays it. No new dependency or queue yet (reasons in [#62](https://github.com/DevAgassi/flower-network/issues/62)).

## Payment expiry

An online order holds its stock for 15 minutes while it waits for its payment (init.md §4.5.7): `orders.payment_expires_at` = `placed_at` + `ONLINE_PAYMENT_HOLD_MINUTES` (15, a constant in [`payment-expiry.service.ts`](../../../apps/api/src/orders/payment-expiry.service.ts), not a setting). Paying clears it.

[`PaymentExpiry`](../../../apps/api/src/orders/payment-expiry.service.ts) is a cron job (`@nestjs/schedule`, every minute, name `order-payment-expiry`) that runs where `OUTBOX_RELAY` is not `off`, the same pattern as [`PickupExpiry`](#pickup-expiry):

1. Read up to 100 orders in `placed` with `payment_expires_at <= now` and `payment_state` not `paid`, oldest first (partial index `orders_payment_expiry`); repeat while a full batch was expired.
2. Each order in its own transaction: `SELECT … FOR UPDATE SKIP LOCKED` (an order being paid or changed is left for the next run), then `OrderTransitions.changeState(tx, id, 'cancel', null)`: state `cancelled` by the system, the reservations released.
3. An order that fails is logged (`warn`) and skipped.

**Why a cron sweep over a DB deadline**: same reasons as for the pickup expiry; no BullMQ, a lost queue cannot strand an expiry. A paid order has no deadline and is never touched. The deadline is also handed to the provider as `expiresAt`.

## Decisions (ORD-03)

| Decision                                         | Why                                                                     |
| ------------------------------------------------ | ----------------------------------------------------------------------- |
| Cron sweep over BullMQ delayed jobs              | see above                                                               |
| The sale is posted at handover, not at placement | the goods are in the store until then; a cancel or expiry only releases |
| The pickup clock starts at `mark_ready`          | the customer is told to come only when the bouquet is ready             |

## Snapshot

`buildOrderRows({ quote, summaries, contact })` is pure:

- per line: `product_name`, `sku` (from the catalog now), `qty`, `unit_price`, `amount`, `adjustment_total`, `total` (from the quote's line breakdown);
- per adjustment: `source_type`, `source_id`, `label`, the **applied** `amount` (after clamping) and the `requested_amount` (what the source asked for), bound to its line or to the order;
- order totals: `item_total`, `adjustment_total`, `promo_total`, `shipment_total`, `total` straight from the quote.

It throws on what an order cannot hold (a caller bug): an unpriced line, a missing variant summary. Shipment-level adjustments are allowed: they carry the `shipment_id` of the order's shipment.

**Cost.** Cost is FIFO over stock batches: known only when the sale consumes them. `unit_cost` and `cost` stay `null` at placement and are set when the sale is posted at handover (pickup `complete`, courier `dispatch`), like `write_off_items.cost`.

## Line kinds and components

`order_items.kind` (enum `order_item_kind`, default `variant`) tells what a line is (POS-04, [Quick sale](../pos/quick-sale.md#custom-bouquet)):

- `variant`: a catalog variant, with `variant_id` and `sku`. Every online line is of this kind.
- `custom_bouquet`: a bouquet the florist built at the counter. `product_name` is the name the florist gave; `variant_id` and `sku` are null. Its components are rows of `order_item_components`.

`variant_id` and `sku` are nullable; CHECKs `order_items_kind_variant` and `order_items_kind_sku` require each to be set exactly when `kind = 'variant'`. Only `pos` orders have bouquet lines (checked by `db:verify`).

`order_item_components` snapshots each component at the sale: `order_item_id`, `variant_id`, `product_name`, `sku`, `qty` (pieces per bouquet, 1 to 1000) and `unit_price` (the price at the sale, above 0). Unique (`order_item_id`, `variant_id`). The bouquet line's `unit_price` is the sum of `unit_price x qty` of its components. The cost of a component is not stored here: the FIFO consumptions of the `sale_pos` movements hold it, and the line keeps the total in `cost` / `unit_cost`.

`OrderItem` in the guest and staff views has `kind`, nullable `variantId` and `sku`, and `components: [{ variantId, productName, sku, qty, unitPrice }]` (empty for a `variant` line). `OrderUpdater` and `recalculateOrder` work on the stored snapshot price, so they need no variant.

Item ids are set before the insert (online placement and counter sale), so reservations, totals and components are matched to a line by its id.

## Tables

| Table                   | Key columns                                                                                                                                                                                                                                                                                                               | Constraints                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orders`                | `number`, `token`, `channel`, `location_id`, `state`, `payment_state`, `shipment_state`, `payment_method`, `contact_*` (null only for `pos`), `customer_id?`, `locale?`, totals, `payment_total` (default 0), `cart_token_hash?`, `pos_sale_key?`, `pickup_expires_at?`, `payment_expires_at?`, `*_metadata`, `placed_at` | unique `number`, `token`, `cart_token_hash`, `pos_sale_key`; `orders_pos_sale_key` and `orders_contact` CHECKs ([Counter sales](#counter-sales-pos)); index `orders_customer_id_idx` on `(customer_id, id)` and expression index `orders_contact_email_lower_idx` on `lower(contact_email)` (for `GET /orders/mine`); `customer_id` references `customers` with `ON DELETE SET NULL`; partial index `orders_pickup_expiry` on `pickup_expires_at` where `ready_for_pickup`; partial index `orders_payment_expiry` on `payment_expires_at` where `placed` and the deadline is set; `orders_payment_deadline`: the deadline only for `online` orders; `total = item_total + shipment_total + adjustment_total`, signs of totals |
| `order_items`           | `order_id`, `kind`, `variant_id?`, `product_name`, `sku?`, `qty`, `unit_price`, `amount`, `adjustment_total`, `total`, `unit_cost?`, `cost?`                                                                                                                                                                              | `amount = unit_price × qty`, `total = amount + adjustment_total ≥ 0`, cost pair both null or both set, `order_items_kind_variant` / `order_items_kind_sku` (variant and SKU set exactly for `kind = 'variant'`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `order_item_components` | `order_item_id`, `variant_id`, `product_name`, `sku`, `qty`, `unit_price`                                                                                                                                                                                                                                                 | unique (`order_item_id`, `variant_id`), `qty` 1 to 1000, `unit_price > 0`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `order_adjustments`     | `order_id`, `order_item_id?` (null = order level), `shipment_id?` (FK), `source_type`, `source_id?`, `label` (for `promotion`, the coupon code), `amount` (applied), `requested_amount` (asked for)                                                                                                                       | `order_adjustments_target`: a `shipping` adjustment has `shipment_id`; `shipment_id` and `order_item_id` are never both set; a `promotion` is `≤ 0`; `order_adjustments_requested_amount`: a charge is never clamped (`amount = requested_amount ≥ 0`), a discount's `amount` is between `requested_amount` and 0; `order_adjustments_requested_sign`: the calculator's sign rules on `requested_amount` (`promotion` < 0, `shipping` ≥ 0, `manual` ≠ 0), so `OrderUpdater` can always recompute                                                                                                                                                                                                                              |

`orders.locale` is `varchar(35)`, nullable (migration `0033_order_locale`): the BCP 47 tag the customer ordered in; orders placed before it stay null.

Enums: `order_state` (all states of init.md §4.5.3, see [States](#states)), `order_payment_state`, `order_payment_method` (`online`, `in_store`), `order_shipment_state`, `order_channel` (`online`, `pos`), `adjustment_source`. Orders and their rows are never deleted. Any order locks the network currency (`MoneySourceRegistry`, source `orders`).
