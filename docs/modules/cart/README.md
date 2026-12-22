---
title: Cart
module: cart
kind: overview
audience: [developer]
---

# Cart

The storefront cart: what a customer is about to buy, from which store. Its own module and tables, not an order (ADR-9). Prices and availability are never stored in the cart: every request reads them live, so the cart always shows what the checkout will charge.

Roadmap: CRT-01 ([#54](https://github.com/DevAgassi/flower-network/issues/54)), IAM-07 ([#185](https://github.com/DevAgassi/flower-network/issues/185), the cart of an account) in [ROADMAP.md](../../../ROADMAP.md) · Decision: [ADR-9](../../decisions/ADR-009-cart-module.md)

## Data model

Two tables ([details](cart.md#tables)): `carts` (its owner: a token hash or a customer, chosen store, optional coupon code, sliding `expires_at`) and `cart_items` (variant and quantity 1–99, no price). A guest cart belongs to the browser that holds its token; a signed-in customer has one cart on every device ([Owner](cart.md#owner)).

## Pieces

| Piece                                                                                              | Code                                                                            | Reference                             |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------- |
| Tables `carts`, `cart_items`                                                                       | [`cart.schema.ts`](../../../apps/api/src/cart/cart.schema.ts)                   | [Cart](cart.md#tables)                |
| `CartRepository` interface, `PgCartRepository`                                                     | [`cart.repository.ts`](../../../apps/api/src/cart/cart.repository.ts)           | [Cart](cart.md#storage)               |
| `cartOwnerOf`, `@CartAccess()`, `@Owner()`: whose cart a request is about                          | [`cart-owner.ts`](../../../apps/api/src/cart/cart-owner.ts)                     | [Cart](cart.md#owner)                 |
| `CartService`: owner, merge, writes, view, `checkout`/`complete`                                   | [`cart.service.ts`](../../../apps/api/src/cart/cart.service.ts)                 | [Cart](cart.md#checkout-for-orders)   |
| `buildCartView`, `cartRevision`: pure view with issues, its fingerprint                            | [`cart-view.ts`](../../../apps/api/src/cart/cart-view.ts)                       | [Cart](cart.md#the-cart-view)         |
| Public endpoints `/cart`                                                                           | [`cart.controller.ts`](../../../apps/api/src/cart/cart.controller.ts)           | [Cart](cart.md#endpoints)             |
| Coupon routes `PUT/DELETE /cart/coupon` ([Promotions](../pricing/promotions.md#cart-and-checkout)) | [`cart.controller.ts`](../../../apps/api/src/cart/cart.controller.ts)           | [Cart](cart.md#endpoints)             |
| Shipping rate preview `GET /cart/shipping-rates`                                                   | [`cart.controller.ts`](../../../apps/api/src/cart/cart.controller.ts)           | [Cart](cart.md#shipping-rate-preview) |
| Delivery slot preview `GET /cart/delivery-slots`                                                   | [`cart.controller.ts`](../../../apps/api/src/cart/cart.controller.ts)           | [Cart](cart.md#delivery-slot-preview) |
| Hourly cleanup of expired carts                                                                    | [`cart-cleanup.service.ts`](../../../apps/api/src/cart/cart-cleanup.service.ts) | [Cart](cart.md#expiry)                |

Tests: [`cart-view.spec.ts`](../../../apps/api/src/cart/cart-view.spec.ts), [`cart-owner.spec.ts`](../../../apps/api/src/cart/cart-owner.spec.ts), [`cart.e2e-spec.ts`](../../../apps/api/test/cart.e2e-spec.ts), [`account-cart.e2e-spec.ts`](../../../apps/api/test/account-cart.e2e-spec.ts).

## How it fits together

```mermaid
flowchart LR
  web[storefront server fn<br/>tokens in cookies] -- X-Cart-Token or<br/>X-Customer-Token --> ctl[CartController]
  ctl --> svc[CartService]
  svc --> repo[(CartRepository<br/>carts, cart_items)]
  svc -->|storefrontVisible, variantSummaries| cat[CatalogService]
  svc -->|available| inv[AvailabilityService]
  svc -->|quote| pr[PriceCalculator]
  svc -->|evaluate coupon| promo[Promotions<br/>pricing]
  svc -->|isActiveStore| loc[LocationsService]
  svc -->|hold the account| cus[CustomersService]
  svc -->|shipping options, preview| ful[DeliveryZonesService<br/>fulfillment]
  ord[orders, ORD-01] -. checkout / complete in its transaction .-> svc
  cron[worker, hourly] --> repo
```

## Rules

- A guest cart is reached only by its token, sent in the `X-Cart-Token` header; the database keeps the token's SHA-256. The cart of an account is reached only by the customer's session (`X-Customer-Token`) and has no token.
- Lock order: the customer, the account's cart, the guest cart ([why](cart.md#locks)).
- Only `PgCartRepository` touches `carts` and `cart_items` (rule §8.9, [CLAUDE.md](../../../CLAUDE.md)).
- Sums come from `PriceCalculator.quote`; the cart adds nothing up itself (rule §8.8, [CLAUDE.md](../../../CLAUDE.md)).
- Only a storefront-visible variant with a price can be added; stock is reported, not enforced, until checkout.
- An expired cart is invisible at once; the cleanup only reclaims space.

## Not yet

- The storefront cart and checkout pages: [Storefront](../storefront/README.md#cart-and-checkout) (STF-03). Delivery is chosen at placement ([Orders](../orders/orders.md)); the cart only previews it.
- Reserving stock at checkout: ORD-03. The order itself is placed by [`POST /orders`](../orders/orders.md) (ORD-01), which calls `checkout` and `complete`.
- Live updates between two open pages: another device shows a change on its next load or action.
- Admin view of carts; abandoned-cart reminders; several named carts or wish lists.
- A Redis `CartRepository`: the load tests showed no need ([ADR-9](../../decisions/ADR-009-cart-module.md#result-of-the-check-plt-09)).

See also: [Journal](journal.md).
