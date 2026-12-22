---
title: Cart
module: cart
kind: reference
audience: [developer]
---

# Cart

How a storefront cart is identified, stored, shown, expired and handed to the order. Overview: [Cart module](README.md).

## Owner

A cart has exactly one owner (CHECK `carts_one_owner`): a **token** (guest cart) or a **customer** (the cart of an account, IAM-07). `cartOwnerOf` reads it from the headers:

| `X-Cart-Token` | `X-Customer-Token` | Cart                                                                  |
| -------------- | ------------------ | --------------------------------------------------------------------- |
| sent           | ignored            | the guest cart of the token; malformed → `400`                        |
| not sent       | a live session     | the one cart of the account                                           |
| not sent       | invalid or ended   | `401`, never a guest: the caller would go on with another cart unseen |
| not sent       | not sent           | `400`                                                                 |

Unknown or expired cart → `404`: the storefront opens a new one. How the storefront picks the header: [Cart and checkout](../storefront/README.md#cart).

### Guest cart

- `POST /cart` without `X-Customer-Token` creates a cart and returns its **token** once: 32 random bytes, base64url (43 characters). Whoever holds it owns the cart; there is no session.
- Never in the URL: request logs record the method and URL, not headers.
- The database keeps only `token_hash` (hex SHA-256), as staff sessions do: a database dump gives no usable tokens.

### Account cart

- `POST /cart` with `X-Customer-Token` opens the one cart of the account, creating it when there is none; `token` in the answer is `null`. A `locationId` replaces the store, the lines stay. Every session of the customer sees the same cart.
- The cart has no token of its own. A token per device would outlive the session, so a signed-out or stolen device would keep the cart.
- Signing out leaves the cart in the account. Deleting the account deletes it (`ON DELETE CASCADE`).

### Merging a guest cart

`POST /cart/merge` with both headers moves the guest cart into the account's cart and deletes it. Answer: the account's cart.

- A variant in both carts keeps the **larger** quantity, not the sum: the same bouquet added on two devices is almost always one wish.
- The store and the coupon of the guest cart win when set: they are the later choice.
- Nothing is dropped. The limit of 50 lines refuses only adding a new line, so a merged cart may hold more.
- Repeating it is safe: an unknown, expired or already merged guest cart adds nothing. The answer is read in the same transaction, so an order placed at the same moment cannot turn a done merge into an error.

### Joining two accounts

When a customer [joins two accounts](../customers/README.md#contacts) (IAM-09), `CartRepository.join` moves the cart of the deleted account into the one that stays, in the transaction of the join. The larger quantity wins here too, but the store and the coupon of the account that stays win when set.

### Locks

Everything that needs several rows takes them in one order: **customer** (`CustomersService.hold`, `FOR KEY SHARE`), **the account's cart**, **the guest cart**. Deleting or joining an account locks [its orders and the customer](../customers/README.md#locks-of-a-whole-account) and then changes its cart, so an order or a merge that locked the cart first would deadlock with it. After `hold` the account cannot disappear until the transaction ends; an account that is already gone is `401`.

`CartRepository.open` is one `INSERT … ON CONFLICT (customer_id) DO UPDATE`, so two devices opening a cart at once get the same one. It first deletes an expired cart of the customer: the old lines must not come back.

## Endpoints

All public (`@Public()`), tag `cart`; each works with either [owner](#owner). Every write answers with the fresh [cart view](#the-cart-view).

| Method   | Path                      | Body              | What                                                                                                                                        |
| -------- | ------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/cart`                   | `{ locationId? }` | create a guest cart or open the account's cart → `201 { token, cart }` (`token` is null for an account); `404` when the store is not active |
| `POST`   | `/cart/merge`             | —                 | [move a guest cart](#merging-a-guest-cart) into the account's cart; needs both headers                                                      |
| `GET`    | `/cart`                   | —                 | the cart view; does not extend the expiry                                                                                                   |
| `PUT`    | `/cart/location`          | `{ locationId }`  | choose the store; `404` when it is not an active store                                                                                      |
| `PUT`    | `/cart/items/{variantId}` | `{ qty }`         | **set** the quantity, adding the line when missing (idempotent)                                                                             |
| `DELETE` | `/cart/items/{variantId}` | —                 | remove the line; `200` also when it was not there                                                                                           |
| `PUT`    | `/cart/coupon`            | `{ code }`        | apply a [coupon code](../pricing/promotions.md); `409 COUPON_NOT_APPLICABLE { reason }` when it does not apply, nothing saved               |
| `DELETE` | `/cart/coupon`            | —                 | remove the code                                                                                                                             |
| `GET`    | `/cart/shipping-rates`    | —                 | [shipping options](#shipping-rate-preview); query `latitude`, `longitude`                                                                   |
| `GET`    | `/cart/delivery-slots`    | —                 | [delivery slots](#delivery-slot-preview) of the cart's store                                                                                |

Limits: `qty` is an integer 1–99 (`400` otherwise); at most 50 lines (`409` for a new line beyond). `PUT` of an item refuses (`400`) a variant that is not storefront-visible (`CatalogService.storefrontVisible`: live, sellable, of an active product) or has no price. Stock is not checked on a write: the customer may still switch the store.

`GET /cart/shipping-rates` returns `{ options }` and `GET /cart/delivery-slots` returns `{ slots }`, not the cart view.

`PUT` sets rather than adds, so a retried request does not double the quantity. "Add one more" is `PUT` with the current quantity + 1.

## The cart view

Built by the pure `buildCartView` from the stored lines and live reads (in the caller's transaction at checkout):

| Field                                                                  | Source                                                                                                    |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `id`, `revision`                                                       | the cart and its [revision](#revision)                                                                    |
| `items[].productId`, `productName`, `sku`                              | `CatalogService.variantSummaries` (deleted variants included)                                             |
| `items[].unitPrice`, `amount`, `total`                                 | `PriceCalculator.quote` of the visible lines; `null` for a line out of totals                             |
| `items[].availableQty`                                                 | `AvailabilityService.available` at the cart's store; `null` without an active store                       |
| `itemTotal`, `adjustmentTotal`, `promoTotal`, `shipmentTotal`, `total` | the quote (promotion discounts included; delivery is added at placement)                                  |
| `coupon` (`code`, `status`, `reason`, `freeShipping`), `adjustments`   | [Promotions](../pricing/promotions.md#cart-and-checkout): the code on the cart and the discounts it gives |
| `issues`, `items[].issues`, `checkoutReady`                            | below                                                                                                     |

Lines keep the order they were first added in (UUIDv7 ids).

### Revision

`revision` (`cartRevision`, 22 characters of a SHA-256) is a fingerprint of what the customer agrees to by ordering: the store, the lines with quantity and price, the coupon and its effect, the total. Names, stock, the order of the lines and the expiry do not change it. `POST /orders` sends `id` and `revision` back; a cart that is no longer the one shown is refused with `409 CART_CHANGED` ([Orders](../orders/orders.md#the-cart-the-customer-saw)). It is computed, never stored.

### Issues

| Issue                   | Level | When                                                                                  | In the totals |
| ----------------------- | ----- | ------------------------------------------------------------------------------------- | ------------- |
| `not_available`         | line  | the variant is no longer storefront-visible (deleted, draft, archived, hidden master) | no            |
| `unpriced`              | line  | the price was removed                                                                 | no            |
| `insufficient_stock`    | line  | the store can sell fewer than `qty` (`availableQty < qty`)                            | yes           |
| `empty`                 | cart  | no lines                                                                              | —             |
| `location_required`     | cart  | no store chosen                                                                       | —             |
| `location_unavailable`  | cart  | the chosen store is archived (or no longer a store)                                   | —             |
| `coupon_not_applicable` | cart  | the code on the cart no longer applies (see `coupon.reason`); blocks checkout         | —             |

A line has at most one issue, in that order. `checkoutReady` is true only with no issue at all.

## Shipping rate preview

`GET /cart/shipping-rates?latitude&longitude` (public) shows what delivery would cost now. Send both coordinates or none (`400` otherwise); without a point the courier option is `address_required`. `409` when the cart has no active store; `404` for an unknown cart.

It answers `{ options: ShippingOption[] }`, pickup first, then courier, each with `method`, `available`, `cost` (`null` when unavailable), `reason`, `distanceM`, `minOrderTotal` ([options and reasons](../fulfillment/delivery-zones.md#options)). It is a preview on the cart's current goods total: placing the order computes it again and may refuse. The cart calls `DeliveryZonesService`; `CartModule` imports `FulfillmentModule`.

## Delivery slot preview

`GET /cart/delivery-slots` (public) lists the courier delivery slots of the cart's store for the next 14 days: `{ slots: [{ startsAt, endsAt, available }] }`, a full slot with `available: false`, slots less than 60 minutes ahead left out. Empty for a store without a delivery schedule. Capacity and booked counts are not exposed. `409` when the cart has no active store; `404` for an unknown cart. The checkout sends the chosen `startsAt` as `slotStart` of `POST /orders` ([order placement](../fulfillment/delivery-slots.md#order-placement)).

## Expiry

- `expires_at = now + 30 days`, moved forward on every write (sliding); a read does not extend it, so a page view costs no write.
- An expired cart is invisible at once: every lookup filters `expires_at > now`.
- `CartCleanup` (`cart-expired-cleanup`, every hour) deletes expired carts in batches of 1000; `cart_items` go by `ON DELETE CASCADE`. It runs where the outbox relay runs (the worker in production, `OUTBOX_RELAY` not `off`), like the inbox prune. A failure is logged as a warning and the next run retries.

## Storage

`CartRepository` (token `CART_REPOSITORY`) is the only way to the tables; `PgCartRepository` implements it on PostgreSQL. Carts are found by a `CartKey` (`{ tokenHash }` or `{ customerId }`) and `now`; writes take the cart id:

| Method                                             | Notes                                                                                               |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `create`, `find(key, now, db?)`                    | `find` returns the cart with its lines, or null when unknown or expired                             |
| `open(tx, …)`, `merge(tx, …)`                      | the account's cart and the [merge](#merging-a-guest-cart), in the caller's transaction after `hold` |
| `join(tx, …)`                                      | the carts of [two accounts](#joining-two-accounts), after both customers are locked                 |
| `lock(key, now, tx)`                               | `find` with `FOR UPDATE` on the cart row, for checkout                                              |
| `setCoupon`, `setLocation`, `removeItem`           | also set the expiry; false when the cart is gone or expired (a write never revives an expired cart) |
| `setItem(cartId, item, expiresAt, maxLines)`       | one transaction, cart row locked: concurrent writes cannot pass the line limit                      |
| `delete(cartId, db?)`, `deleteExpired(now, limit)` | the order's completion and the cleanup                                                              |

A Redis implementation could replace it (ADR-9); `lock` and `delete` take the caller's transaction because cart → order → reservation is one transaction.

### Tables

- `carts`: `id` (UUIDv7), `token_hash` (unique, null for an account's cart), `customer_id` → `customers` on delete cascade (unique, null for a guest cart), CHECK `carts_one_owner` (exactly one of the two), `location_id` → `locations` (nullable), `coupon_code_id` → `coupon_codes` (nullable, on delete set null), `expires_at` (indexed), `created_at`, `updated_at`.
- `cart_items`: `id` (UUIDv7), `cart_id` → `carts` on delete cascade, `variant_id` → `product_variants`, `qty` (`CHECK 1–99`), timestamps; unique `(cart_id, variant_id)`.
- No price and no money column: nothing to register in `MoneySourceRegistry`.

## Checkout (for orders)

`OrdersService.placeFromCart` ([orders](../orders/orders.md#placing-an-order), ORD-01) creates the order in one transaction with the cart:

```ts
await db.transaction(async (tx) => {
  // For an account's cart: customers.hold(tx, customerId) first.
  const cart = await carts.checkout(owner, tx, seen); // locks the cart, checks it again
  // … write the order from cart.lines / cart.quote, reserve stock (ORD-03) …
  await carts.complete(cart.cartId, tx); // deletes the cart
});
```

- `checkout(owner, tx, seen?)` locks the cart row and rebuilds the view **inside `tx`**: visibility, prices and availability are read there. `404` when the cart is gone, or is not the cart `seen.id`; `409` listing the issues when it is not `checkoutReady`; `409 CART_CHANGED` when its revision is not `seen.revision`. It returns `cartId`, `locationId`, the priced `lines` (`key` = variant id, `variantId`, `qty`, `unitPrice`) and the full `quote`.
- Availability at checkout is a check, not a guarantee: the reservation (ORD-03) locks the stock rows in the same transaction and is what prevents overselling.
- `complete(cartId, tx)` deletes the cart and its lines.
