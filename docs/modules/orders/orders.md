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

The token is **stored as is**, unlike the cart token (SHA-256 only). Notifications ([NTF-02](../notifications/README.md#order-messages)) put the status link into every message, so the value must be recoverable; and the token only grants reading the row it is stored in, so a database reader learns nothing more from it.

## Endpoints

Tag `orders`.

| Method | Path                           | Access                                                                        | What                                                                                                                                                                                                                                                                                   |
| ------ | ------------------------------ | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/orders`                      | public, `X-Cart-Token` or `X-Customer-Token` ([owner](../cart/cart.md#owner)) | place the cart → `201 { token, order }` (guest view); body `{ cart?: { id, revision }, contact: { name, phone, email? }, shipment, paymentMethod, locale? }`                                                                                                                           |
| `GET`  | `/orders/guest`                | public, header `X-Order-Token`                                                | guest view: number, states, `paymentMethod`, `paymentExpiresAt`, store, `pickupExpiresAt`, lines, adjustments, totals, `shipment: { method, state, cost }`, and `history: [{ state, at }]`, the order states so far, oldest first (STF-08) — **no contact data, no address, no staff** |
| `GET`  | `/orders/mine`                 | customer, header `X-Customer-Token`                                           | the signed-in customer's [orders](#orders-of-a-customer), cursor page, newest first                                                                                                                                                                                                    |
| `GET`  | `/orders`                      | `orders:read`                                                                 | cursor page of summaries (with `shipmentState`), newest first; `?q`, `?locationId`, `?state`, `?channel`, `?customerId`, `?refundDue`                                                                                                                                                  |
| `GET`  | `/orders/{number}`             | `orders:read`                                                                 | staff view: guest view (with `pickupExpiresAt`) + `channel`, `contact`, `customerId`, line `unitCost` / `cost`, `shipment: { method, state, address, cost, latitude, longitude, distanceM }`                                                                                           |
| `POST` | `/orders/{number}/transitions` | `orders:fulfil`                                                               | body `{ event }`: `confirm`, `start_assembly`, `mark_ready`, `dispatch`, `complete` → staff view                                                                                                                                                                                       |
| `GET`  | `/orders/{number}/history`     | `orders:read`                                                                 | [state history](order-states.md#state-history) of the order, its payments and its shipment, oldest first                                                                                                                                                                               |
| `POST` | `/orders/{number}/cancel`      | `orders:cancel`                                                               | cancel → staff view                                                                                                                                                                                                                                                                    |

- `shipment` is `{ method: 'pickup' }` or `{ method: 'courier', address, latitude, longitude }` (address 1–500 characters, trimmed; the point is where the courier goes); see [Shipments](../fulfillment/shipments.md#placing). The delivery cost is part of `shipmentTotal` and `total`; see [Delivery zones](../fulfillment/delivery-zones.md#delivery-cost-in-the-order).
- `POST /orders`: `400` bad header or body (including a missing or invalid `shipment`, a missing `paymentMethod`, or `in_store` with a courier shipment, or no `cart` for the cart of an account); `401` no `X-Cart-Token` and an ended customer session; `404` unknown or expired cart with no order from it; `409` with `code: CART_CHANGED` ([below](#the-cart-the-customer-saw)), or the cart is not ready, the message lists the cart and line issues (`location_required`, `insufficient_stock (<variantId>)`, …), or `paymentMethod` is `online` while no payment provider can take it (none enabled or none accepting the network currency; `OnlinePaymentGate`), or the chosen delivery is refused (the store does not deliver, the address is outside the zones, the goods total is below the zone's minimum); nothing is written and the cart is kept.
- `locale` is optional and must be one of the supported locales (`LOCALES`, exact tag), else `400 Unsupported locale`. It is stored in `orders.locale` and returned as `locale` by the guest and the staff view. The storefront checkout sends its route locale.
- `POST /orders` from the cart of an account always sets `orders.customer_id`. From a guest cart (`X-Cart-Token`) a valid `X-Customer-Token` sets it too; there an invalid or ended one places a guest order and never fails the request ([Customers](../customers/README.md#orders-linking)).
- The guest view leaves out the contact because status links get forwarded (to the recipient, in a chat).
- Transitions and cancel: `403` outside the user's locations, `404` unknown number, `409` the event is not allowed from the current [state](order-states.md#states) (also the loser of two concurrent calls) or not for the shipment's method (`dispatch` on a pickup order, `mark_ready` on a courier order); `complete` of an unpaid order is `409` code `payment_required`.
- `GET /orders/{number}/history` answers like `GET /orders/{number}`: `401` without a session, `403` without `orders:read` or for another store's order, `404` unknown number.
- `GET /orders?customerId=<uuid>` (IAM-08) lists the orders of one [customer](../customers/README.md#staff-read-api-and-admin-screen) for the admin customer profile: orders placed while signed in plus guest orders of the customer's verified email or phone, the same set as `GET /orders/mine` (shared predicate). The location scope still applies. An unknown customer gives an empty page; a non-uuid value is `400`.
- Staff reads: a florist sees only their locations (`403` for another location's order or `?locationId`); `unitCost` / `cost` are `null` without `inventory:costs`, and until the sale is posted.
- `customerId` in the staff view is the account the order was placed from; null for a guest order, a counter sale and after the account was deleted. It links the admin's order page to the customer.

### Staff search

`GET /orders?q=` (ADM-08, 1-100 characters, trimmed) matches a part of the number, the buyer's name or email, case-insensitive with `%` and `_` literal, or, for a term written like a phone (only digits, spaces and `+ - . ( ) /`, at least 3 digits), those digits inside the buyer's phone with every non-digit ignored on both sides ([`phoneContains`](../../../apps/api/src/database/phone-search.ts), shared with the customer and the counter pickup search). It combines with the other filters and keeps the location scope. The recipient is not searched: they live in `shipments`, and the [pickup search](../pos/pickup-handover.md) covers the case at the counter.

**Trigram indexes serve the search** (ORD-07): four `pg_trgm` GIN indexes, `orders_number_trgm_idx`, `orders_contact_name_trgm_idx`, `orders_contact_email_trgm_idx` and `orders_contact_phone_trgm_idx`. The fields are joined with `OR`, so a searched field without its index makes PostgreSQL read the whole table again: a new field needs an index too. The phone index is declared with `phoneColumnDigits`, the same expression the search uses; an e2e test checks that every field is served by its index.

Median database time on 1,000,000 generated orders (half of them counter sales, PostgreSQL 17, warm cache, no store filter):

| Search                                  | Without the indexes | With them  |
| --------------------------------------- | ------------------- | ---------- |
| nothing found, by name or email         | 0.9 s               | under 1 ms |
| nothing found, by phone                 | 1.1 s               | 6 ms       |
| one order, by number                    | 0.8 s               | 2 ms       |
| one order, by phone                     | 1.1 s               | 9 ms       |
| one order, by a full `@gmail.com` email | 0.9 s               | 30 ms      |
| common name                             | under 1 ms          | under 1 ms |
| 2 characters, nothing found             | 0.7 s               | 0.8 s      |

- A full email is the slowest indexed search, because all the generated emails share one domain and its trigrams are in every entry; the part before `@` alone takes 1 ms.
- A term under 3 characters holds no trigram, so a rare one still reads the table.
- The indexes take 91 MB. They add about 0.25 ms to placing an order and 0.35 ms to a change of its state (one client, before: 1.2 ms and 1.0 ms).
- They are built with `fastupdate = off`: [why](journal.md).

No index serves the `state` filter: a rare state took 0.06 s on the same number of orders (ADM-08).

## Orders of a customer

IAM-03 ([#67](https://github.com/DevAgassi/flower-network/issues/67)). `GET /orders/mine` (route declared before `/orders/{number}`) is open to a signed-in [customer](../customers/README.md), not to staff; `401` without a valid `X-Customer-Token`. Query: `limit` (1-50, default 50) and `cursor` (the `nextCursor` of the previous page).

- **Which orders:** `customer_id` is the customer, **or** `customer_id` is null and `lower(contact_email)` equals the customer's email, or `contact_email` is null and `contact_mobile` equals the customer's verified phone. An order with an email is not matched by phone, because the phone may be mistyped. The sign-in link verified both, so guest orders placed before the account existed show up, and another customer's orders never do. The id and the contacts come from the guard; the orders module reads only its own table. The profile's typed phone is not verified and is never compared.
- **`contact_mobile`** (IAM-05) is `contact_phone` in E.164, read in the country of the network settings when the order is placed; null for a landline or an unreadable number.
- **Item:** `number`, `token` (opens the [status page](../storefront/README.md#order-status-page)), `state`, `paymentState`, `method`, `locationId`, `total`, `placedAt`. No store name or currency: the guest view has none either. `method` comes from `ShipmentsService.methodsForOrders`; orders never read `shipments`.
- **Order:** newest first (`id` descending, UUIDv7), cursor page.
- **After two accounts are [joined](../customers/README.md#contacts)** (IAM-09) `customer_id` of the orders points to the account that stays; `updated_at` does not change. A join and an account deletion [lock these orders](../customers/README.md#locks-of-a-whole-account) before the customer, so they wait for a payment or a state change in progress.
- **After account deletion** the foreign key sets `customer_id` to null; the orders stay and are reachable by their token.

## Placing an order

`OrdersService.placeFromCart({ owner, seen }, contact, …)`, one `db.transaction()`:

1. `CustomersService.hold` keeps the account of a signed-in customer from being deleted meanwhile; then `CartService.checkout(owner, tx, seen)` locks the cart and checks it again (visibility, prices, availability read in `tx`). In this order, or it deadlocks with an account deletion ([locks](../cart/cart.md#locks)).
2. `CatalogService.variantSummaries(ids, tx)` gives the name and SKU to [snapshot](#snapshot).
3. With a coupon on the cart, `Promotions.evaluateForCheckout` locks the promotion and the quote gets `promotion` adjustments ([Promotions](../pricing/promotions.md)). `DeliveryZonesService.options(tx, …)` computes the shipping options from the cart's goods total after discounts; the chosen method unavailable → `409`. A courier cost above 0 is added as a `shipping` adjustment (`Delivery`, targeting the shipment) through `PriceCalculator.calculate`, so the totals include it.
4. Insert, in this order: `orders` (`channel = online`, `state = placed`, `payment_state = pending`, `shipment_state = pending`, `payment_method` from the body, `payment_expires_at` = `placed_at` + 15 minutes for `online` and null for `in_store`, `location_id` = the cart's store), `order_items`, the [shipment](../fulfillment/shipments.md) with its rates (`ShipmentsService.create(tx, …)`, from the body's `shipment`, the cart's store, `pending`), then `order_adjustments` (the shipping one gets `shipment_id` and `source_id` = the selected rate id).
   A code that gave nothing is not redeemed. After the rows are written, `Promotions.redeem` stores the redemption of the order (free-shipping discount is a `promotion` adjustment on the shipment, added once the delivery cost is known).
5. `CartService.complete(cartId, tx)` deletes the cart.

`StockReservations.reserve` runs after the items are inserted, in the same transaction, for the order's store: `made_to_order` kits reserve their components. Short stock → `409`, nothing is written ([Reservations](../inventory/reservations.md)).

An `in_store` order is confirmed in the same transaction (`confirm`, system actor): there is nothing to wait for, the customer pays at the counter when collecting ([Pickup handover](../pos/pickup-handover.md), POS-05). An `online` order stays `placed` until it is paid, see [Payment expiry](order-states.md#payment-expiry). Payments: [Payments](../payments/payments.md).

### Idempotency

The cart is the idempotency key (rule §8.7 in [CLAUDE.md](../../../CLAUDE.md)): one cart becomes at most one order. The order keeps the cart's id in `cart_id` and, for a guest cart, the token's SHA-256 in `cart_token_hash` (both unique). When `checkout` answers `404`, the service looks for the order of that cart (a guest: by the token's hash; an account: by `cart.id` from the body among the customer's own orders) and returns it — same `token`, same body, `201`:

- a retry after a lost response finds the cart deleted and the order present;
- two concurrent submits serialize on the cart's row lock (`FOR UPDATE`); the second one wakes up to a deleted cart and, in a new statement under READ COMMITTED, sees the first one's committed order; the two may come from two devices of one account;
- an account's next cart has another id, so a late retry returns the old order and never places the new cart.

### The cart the customer saw

Another device of the account may change the cart while the checkout is open, and a price may change under any cart. The body therefore names the cart that was shown: `cart: { id, revision }` from the [cart view](../cart/cart.md#revision). A different revision is `409` with `code: CART_CHANGED`: nothing is written, the caller shows the cart again. Required for the cart of an account, where `id` is also the idempotency key; optional for a guest cart (the storefront always sends it).

## Counter sales (`pos`)

[`OrdersService.createPosSale(tx, { ticket, key, discounts })`](../../../apps/api/src/orders/orders.service.ts) writes a counter sale in the caller's transaction (POS-01, [Quick sale](../pos/quick-sale.md)): an order of `channel = pos`, `payment_method = in_store`, `locale`, `customer_id`, `cart_id` and `cart_token_hash` null, no payment deadline, `pos_sale_key` = the idempotency key, with its items (snapshot like any order; a custom bouquet is a line of kind `custom_bouquet`, see [Line kinds](#line-kinds-and-components)), the stock reserved and a pickup shipment at the store with its free pickup rate selected. `404` when the location is not an active store; `409` naming the variants that are not sold at the storefront or have no price, or `insufficient_stock` from the reservation. The ticket comes priced by [`PosTickets`](../../../apps/api/src/orders/pos-tickets.service.ts): its discounts and florist fees become `manual` adjustments with `reason`, `note`, `approved_by` and `limit_percent`, its promo code a `promotion` one with a redemption ([POS-06](../pos/discounts.md)). `findPosSale(tx, key)` returns the sale made with a key.

- **No contact:** `contact_name` and `contact_phone` are nullable, only for `pos` (CHECK `orders_contact`). Staff views return `contact: null` for such an order.
- **`pos_sale_key`** (`uuid`): set exactly for channel `pos` (CHECK `orders_pos_sale_key`), unique (`orders_pos_sale_key_unique`).
- The caller then pays the order ([`recordCounterPayment`](../payments/payments.md#counter-payments)) and applies the event `sell`; the result is `completed` / `paid` / shipment `delivered`.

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

| Table                   | Key columns                                                                                                                                                                                                                                                                                                                                                                                                                                    | Constraints                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orders`                | `number`, `token`, `channel`, `location_id`, `state`, `payment_state`, `shipment_state`, `payment_method`, `contact_*` (null only for `pos`), `contact_mobile?`, `customer_id?`, `locale?`, totals, `payment_total` (default 0), `refund_total` (default 0, [Refunds](../payments/refunds.md)), `cart_id?`, `cart_token_hash?`, `pos_sale_key?`, `pickup_expires_at?`, `pickup_reminder_at?`, `payment_expires_at?`, `*_metadata`, `placed_at` | unique `number`, `token`, `cart_id` (no foreign key: the cart is deleted), `cart_token_hash`, `pos_sale_key`; `orders_pos_sale_key` and `orders_contact` CHECKs ([Counter sales](#counter-sales-pos)); index `orders_customer_id_idx` on `(customer_id, id)` and expression index `orders_contact_email_lower_idx` on `lower(contact_email)` and index `orders_contact_mobile_idx` (for `GET /orders/mine`); `customer_id` references `customers` with `ON DELETE SET NULL`; partial index `orders_pickup_expiry` on `pickup_expires_at` where `ready_for_pickup`; partial index `orders_pickup_reminder` on `pickup_reminder_at` where `ready_for_pickup` and the reminder is set; `orders_pickup_reminder_before_deadline`: the reminder is null, or the deadline is set and the reminder is before it; partial index `orders_payment_expiry` on `payment_expires_at` where `placed` and the deadline is set; `orders_payment_deadline`: the deadline only for `online` orders; `total = item_total + shipment_total + adjustment_total`, signs of totals |
| `order_items`           | `order_id`, `kind`, `variant_id?`, `product_name`, `sku?`, `qty`, `unit_price`, `amount`, `adjustment_total`, `total`, `unit_cost?`, `cost?`                                                                                                                                                                                                                                                                                                   | `amount = unit_price × qty`, `total = amount + adjustment_total ≥ 0`, cost pair both null or both set, `order_items_kind_variant` / `order_items_kind_sku` (variant and SKU set exactly for `kind = 'variant'`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `order_item_components` | `order_item_id`, `variant_id`, `product_name`, `sku`, `qty`, `unit_price`                                                                                                                                                                                                                                                                                                                                                                      | unique (`order_item_id`, `variant_id`), `qty` 1 to 1000, `unit_price > 0`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `order_adjustments`     | `order_id`, `order_item_id?` (null = order level), `shipment_id?` (FK), `source_type`, `source_id?`, `label` (for `promotion`, the coupon code), `amount` (applied), `requested_amount` (asked for); for a `manual` one of the counter also `reason`, `note?`, `approved_by?`, `limit_percent?` (the limit at that moment, null for a fee)                                                                                                     | `order_adjustments_target`: a `shipping` adjustment has `shipment_id`; `shipment_id` and `order_item_id` are never both set; a `promotion` is `≤ 0`; `order_adjustments_requested_amount`: a charge is never clamped (`amount = requested_amount ≥ 0`), a discount's `amount` is between `requested_amount` and 0; `order_adjustments_requested_sign`: the calculator's sign rules on `requested_amount` (`promotion` < 0, `shipping` ≥ 0, `manual` ≠ 0), so `OrderUpdater` can always recompute                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

`orders.locale` is `varchar(35)`, nullable (migration `0033_order_locale`): the BCP 47 tag the customer ordered in; orders placed before it stay null.

Enums: `order_state` (all states, see [States](order-states.md#states)), `order_payment_state`, `order_payment_method` (`online`, `in_store`), `order_shipment_state`, `order_channel` (`online`, `pos`), `adjustment_source`. Orders and their rows are never deleted. Any order locks the network currency (`MoneySourceRegistry`, source `orders`).

## States and transitions

The three state machines, `OrderTransitions`, `OrderUpdater`, the state history and the payment and pickup expiry are described in [Order states and transitions](order-states.md).
