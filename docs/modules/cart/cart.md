---
title: Cart
module: cart
kind: reference
audience: [developer]
---

# Cart

How a storefront cart is identified, stored, shown, expired and handed to the order. Overview: [Cart module](README.md).

## Token

- `POST /cart` creates a cart and returns its **token** once: 32 random bytes, base64url (43 characters). Whoever holds it owns the cart; there is no session.
- The client sends it in the **`X-Cart-Token`** header. Never in the URL: request logs record the method and URL, not headers.
- The database keeps only `token_hash` (hex SHA-256), as staff sessions do: a database dump gives no usable tokens.
- Missing or malformed header → `400`. Unknown or expired token → `404`: the storefront starts a new cart.
- The storefront keeps the token in an httpOnly cookie (`flower_cart`) on its server side and calls the API from server functions (STF-03): [Cart and checkout](../storefront/README.md#cart-and-checkout).

## Endpoints

All public (`@Public()`), tag `cart`. Every write answers with the fresh [cart view](#the-cart-view).

| Method   | Path                      | Body              | What                                                                                                                          |
| -------- | ------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/cart`                   | `{ locationId? }` | create → `201 { token, cart }`; `404` when the store is not active                                                            |
| `GET`    | `/cart`                   | —                 | the cart view; does not extend the expiry                                                                                     |
| `PUT`    | `/cart/location`          | `{ locationId }`  | choose the store; `404` when it is not an active store                                                                        |
| `PUT`    | `/cart/items/{variantId}` | `{ qty }`         | **set** the quantity, adding the line when missing (idempotent)                                                               |
| `DELETE` | `/cart/items/{variantId}` | —                 | remove the line; `200` also when it was not there                                                                             |
| `PUT`    | `/cart/coupon`            | `{ code }`        | apply a [coupon code](../pricing/promotions.md); `409 COUPON_NOT_APPLICABLE { reason }` when it does not apply, nothing saved |
| `DELETE` | `/cart/coupon`            | —                 | remove the code                                                                                                               |
| `GET`    | `/cart/shipping-rates`    | —                 | [shipping options](#shipping-rate-preview); query `latitude`, `longitude`                                                     |
| `GET`    | `/cart/delivery-slots`    | —                 | [delivery slots](#delivery-slot-preview) of the cart's store                                                                  |

Limits: `qty` is an integer 1–99 (`400` otherwise); at most 50 lines (`409` for a new line beyond). `PUT` of an item refuses (`400`) a variant that is not storefront-visible (`CatalogService.storefrontVisible`: live, sellable, of an active product) or has no price. Stock is not checked on a write: the customer may still switch the store.

`GET /cart/shipping-rates` returns `{ options }` and `GET /cart/delivery-slots` returns `{ slots }`, not the cart view.

`PUT` sets rather than adds, so a retried request does not double the quantity. "Add one more" is `PUT` with the current quantity + 1.

## The cart view

Built by the pure `buildCartView` from the stored lines and live reads (in the caller's transaction at checkout):

| Field                                                                  | Source                                                                                                    |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `items[].productId`, `productName`, `sku`                              | `CatalogService.variantSummaries` (deleted variants included)                                             |
| `items[].unitPrice`, `amount`, `total`                                 | `PriceCalculator.quote` of the visible lines; `null` for a line out of totals                             |
| `items[].availableQty`                                                 | `AvailabilityService.available` at the cart's store; `null` without an active store                       |
| `itemTotal`, `adjustmentTotal`, `promoTotal`, `shipmentTotal`, `total` | the quote (promotion discounts included; delivery is added at placement)                                  |
| `coupon` (`code`, `status`, `reason`, `freeShipping`), `adjustments`   | [Promotions](../pricing/promotions.md#cart-and-checkout): the code on the cart and the discounts it gives |
| `issues`, `items[].issues`, `checkoutReady`                            | below                                                                                                     |

Lines keep the order they were first added in (UUIDv7 ids).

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

`GET /cart/shipping-rates?latitude&longitude` (public, header `X-Cart-Token`) shows what delivery would cost now. Send both coordinates or none (`400` otherwise); without a point the courier option is `address_required`. `409` when the cart has no active store; `404` for an unknown cart.

It answers `{ options: ShippingOption[] }`, pickup first, then courier, each with `method`, `available`, `cost` (`null` when unavailable), `reason`, `distanceM`, `minOrderTotal` ([options and reasons](../fulfillment/delivery-zones.md#options)). It is a preview on the cart's current goods total: placing the order computes it again and may refuse. The cart calls `DeliveryZonesService`; `CartModule` imports `FulfillmentModule`.

## Delivery slot preview

`GET /cart/delivery-slots` (public, header `X-Cart-Token`) lists the courier delivery slots of the cart's store for the next 14 days: `{ slots: [{ startsAt, endsAt, available }] }`, a full slot with `available: false`, slots less than 60 minutes ahead left out. Empty for a store without a delivery schedule. Capacity and booked counts are not exposed. `409` when the cart has no active store; `404` for an unknown cart. The checkout sends the chosen `startsAt` as `slotStart` of `POST /orders` ([order placement](../fulfillment/delivery-slots.md#order-placement)).

## Expiry

- `expires_at = now + 30 days`, moved forward on every write (sliding); a read does not extend it, so a page view costs no write.
- An expired cart is invisible at once: every lookup filters `expires_at > now`.
- `CartCleanup` (`cart-expired-cleanup`, every hour) deletes expired carts in batches of 1000; `cart_items` go by `ON DELETE CASCADE`. It runs where the outbox relay runs (the worker in production, `OUTBOX_RELAY` not `off`), like the inbox prune. A failure is logged as a warning and the next run retries.

## Storage

`CartRepository` (token `CART_REPOSITORY`) is the only way to the tables; `PgCartRepository` implements it on PostgreSQL. Carts are found by token hash and `now`; writes take the cart id:

| Method                                             | Notes                                                                                               |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `create`, `find(hash, now, db?)`                   | `find` returns the cart with its lines, or null when unknown or expired                             |
| `lock(hash, now, tx)`                              | `find` with `FOR UPDATE` on the cart row, for checkout                                              |
| `setCoupon`, `setLocation`, `removeItem`           | also set the expiry; false when the cart is gone or expired (a write never revives an expired cart) |
| `setItem(cartId, item, expiresAt, maxLines)`       | one transaction, cart row locked: concurrent writes cannot pass the line limit                      |
| `delete(cartId, db?)`, `deleteExpired(now, limit)` | the order's completion and the cleanup                                                              |

A Redis implementation could replace it (ADR-9); `lock` and `delete` take the caller's transaction because cart → order → reservation is one transaction.

### Tables

- `carts`: `id` (UUIDv7), `token_hash` (unique), `location_id` → `locations` (nullable), `coupon_code_id` → `coupon_codes` (nullable, on delete set null), `expires_at` (indexed), `created_at`, `updated_at`.
- `cart_items`: `id` (UUIDv7), `cart_id` → `carts` on delete cascade, `variant_id` → `product_variants`, `qty` (`CHECK 1–99`), timestamps; unique `(cart_id, variant_id)`.
- No price and no money column: nothing to register in `MoneySourceRegistry`. No customer column: the cart belongs to the browser; the order takes the customer at placement (IAM-03).

## Checkout (for orders)

`OrdersService.placeFromCart` ([orders](../orders/orders.md#placing-an-order), ORD-01) creates the order in one transaction with the cart:

```ts
await db.transaction(async (tx) => {
  const cart = await carts.checkout(token, tx); // locks the cart, checks it again
  // … write the order from cart.lines / cart.quote, reserve stock (ORD-03) …
  await carts.complete(cart.cartId, tx); // deletes the cart
});
```

- `checkout(token, tx)` locks the cart row and rebuilds the view **inside `tx`**: visibility, prices and availability are read there. `404` when the cart is gone; `409` listing the issues when it is not `checkoutReady`. It returns `cartId`, `locationId`, the priced `lines` (`key` = variant id, `variantId`, `qty`, `unitPrice`) and the full `quote`.
- Availability at checkout is a check, not a guarantee: the reservation (ORD-03) locks the stock rows in the same transaction and is what prevents overselling.
- `complete(cartId, tx)` deletes the cart and its lines.
