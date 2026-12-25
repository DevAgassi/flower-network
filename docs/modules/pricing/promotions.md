---
title: Promotions and coupon codes
module: pricing
kind: reference
audience: [developer]
---

# Promotions and coupon codes

PRI-02 ([#84](https://github.com/DevAgassi/flower-network/issues/84)). A **promotion** has rules (conditions) and actions (what it gives). A customer reaches it through a **coupon code** typed into the cart. The cart shows the discount live; placement evaluates the code again inside the order transaction under a lock on the promotion, writes `promotion` adjustments and a **redemption**. A cancelled or expired order releases its redemption. The sums themselves stay in [`PriceCalculator`](calculator.md).

```
PUT /cart/coupon ──► Promotions.evaluate (no lock) ──► cart view: coupon + discount
POST /orders ──► CartService.checkout ──► Promotions.evaluateForCheckout (FOR UPDATE on the promotion)
             ──► adjustments (+ free shipping once the delivery cost is known) ──► order rows
             ──► Promotions.redeem(tx, …)
cancel / expire_pickup ──► Promotions.release(tx, orderId)
```

Code: [`promotions.service.ts`](../../../apps/api/src/pricing/promotions.service.ts) (`Promotions`: `findCode`, `evaluate`, `evaluateForCheckout`, `redeem`, `release`), [`promotions-admin.service.ts`](../../../apps/api/src/pricing/promotions-admin.service.ts) (`PromotionsAdmin`, staff CRUD), pure [`promotion-engine.ts`](../../../apps/api/src/pricing/promotion-engine.ts) (`evaluatePromotion`, `freeShippingAdjustment`, `percentOf`), [`promotions.contract.ts`](../../../apps/api/src/pricing/promotions.contract.ts), [`promotions.controller.ts`](../../../apps/api/src/pricing/promotions.controller.ts), [`pricing.schema.ts`](../../../apps/api/src/pricing/pricing.schema.ts). Tests: `promotion-engine.spec.ts`, `promotions.contract.spec.ts`, [`promotions-checkout.e2e-spec.ts`](../../../apps/api/test/promotions-checkout.e2e-spec.ts) and the staff e2e.

## Tables

| Table                   | Columns                                                                                                                                                           |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `promotions`            | `id`, `name` (staff-facing), `description`, `active`, `starts_at`, `expires_at` (nullable, `starts_at < expires_at`), `usage_limit` (nullable, `> 0`), timestamps |
| `promotion_rules`       | `id`, `promotion_id` (cascade), `type`, `config` jsonb                                                                                                            |
| `promotion_actions`     | `id`, `promotion_id` (cascade), `type`, `config` jsonb                                                                                                            |
| `coupon_codes`          | `id`, `promotion_id` (cascade), `code` (upper case, unique), `usage_limit` (nullable, `> 0`), `created_at`                                                        |
| `promotion_redemptions` | `id`, `promotion_id`, `coupon_code_id` (restrict), `order_id` (unique), `created_at`, `released_at`                                                               |

`carts.coupon_code_id` (nullable, `on delete set null`) is the code the customer entered. Usage of a promotion or a code is the number of redemptions with `released_at is null`. `config` is stored without `type`, money as strings; the API bodies are flat (`{ type: 'item_total', minAmount }`).

## Rules (all must pass)

| Body                                | Passes when                                                             |
| ----------------------------------- | ----------------------------------------------------------------------- |
| `{ type: 'item_total', minAmount }` | the priced line amounts before discounts add up to at least `minAmount` |
| `{ type: 'product', productIds }`   | at least one line's product is in the list                              |
| `{ type: 'taxon', taxonIds }`       | at least one line's product is in one of the taxons or their subtrees   |
| `{ type: 'location', locationIds }` | the cart's store is in the list                                         |

At most one rule of each type. **Eligible lines** for line actions: a line matching every `product` and `taxon` rule (no such rules, every line).

## Actions

| Body                                                        | Adjustment                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `{ type: 'order_discount', percent }` or `{ amount }`       | target `order`; a percent applies to the line totals after this promotion's line discounts |
| `{ type: 'line_discount', percent }` or `{ amountPerUnit }` | target each eligible line; percent of the line amount, or `amountPerUnit × qty`            |
| `{ type: 'free_shipping' }`                                 | target `shipment`, minus the delivery cost; added at placement once the rate is known      |

At least one action, at most one of each type. A percent is 1-100 and rounds half up to the minor unit (`(base × percent + 50) / 100`, integers). The calculator clamps as before and the order keeps the requested amount. Money in rules and actions is registered in `MoneySourceRegistry` as source `pricing`.

## Evaluation result

Either applicable (the adjustments and a `freeShipping` flag) or a reason: `not_found`, `inactive`, `not_started`, `expired`, `usage_limit_reached`, `code_usage_limit_reached`, `location_not_eligible`, `min_total_not_met`, `no_eligible_items`.

## Concurrency

`evaluateForCheckout` locks the promotion row `FOR UPDATE` before counting redemptions, and the lock lasts until the order transaction commits: two checkouts cannot both take the last use. Lock order: cart, promotion, stock rows (placement); order, promotion (release); staff edits lock only the promotion. No cycle.

At the counter (POS-06) the order is: sale key, cash shift, promotion, discount approval, stock rows.

## At the counter

A sale at the counter takes the same codes with the same rules and usage limits, and writes the same redemption ([Discounts, fees and promo codes](../pos/discounts.md#promo-code)). A custom bouquet has no variant: it counts for the order total and an order discount, and never matches a product or taxon rule.

## Redemption and release

- Placement writes a redemption only when the final order holds at least one `promotion` adjustment of that promotion. A free-shipping code on a pickup, or a percent that rounds to 0, does not use the code up.
- `cancel` and `expire_pickup` ([`OrderTransitions`](../orders/order-states.md#ordertransitions)) call `release`: `released_at` is set and the row stays for history, so the use is free again.
- The order keeps its adjustments at the requested amounts; [`OrderUpdater`](../orders/order-states.md#orderupdater) re-clamps them as before. Promotions are not evaluated again for a placed order.

## Staff API

Tag `promotions`, permission `promotions:manage` (owner, admin; others get `403`). Cursor pagination, newest first.

| Method   | Path                              | What                                                                                                        |
| -------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET`    | `/promotions`                     | page; query `limit`, `cursor`, `active`                                                                     |
| `POST`   | `/promotions`                     | create with rules and actions; `201`, `400` invalid body or unknown ids                                     |
| `GET`    | `/promotions/{id}`                | the promotion with rules, actions, `usageCount`, `codeCount`; `404`                                         |
| `PUT`    | `/promotions/{id}`                | change it; rules and actions are replaced as a whole; `404`                                                 |
| `GET`    | `/promotions/{id}/codes`          | page of codes with their usage                                                                              |
| `POST`   | `/promotions/{id}/codes`          | `{ code }` or `{ batch: { count ≤ 1000, prefix?, usageLimit? } }`; `201 { codes }`; `409 COUPON_CODE_TAKEN` |
| `DELETE` | `/promotions/{id}/codes/{codeId}` | `204`; `409` when the code was ever redeemed                                                                |

Generated codes are the prefix plus 10 characters of `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`. There is no delete of a promotion: set `active = false`.

## Cart and checkout

- `PUT /cart/coupon { code }` and `DELETE /cart/coupon` ([Cart](../cart/cart.md#endpoints)). A code that does not apply now is refused with `409 COUPON_NOT_APPLICABLE { reason }` and not saved.
- The cart view gets `coupon` (`code`, `status` `applied` or `not_applicable`, `reason`, `freeShipping`), `adjustments` and `promoTotal`. A saved code that stopped applying marks the view `not_applicable` and adds the issue `coupon_not_applicable`, so `checkoutReady` is false; the customer removes the code or fixes the cart.
- Placement re-evaluates under the lock, adds the free-shipping adjustment after the delivery cost is known, and passes the goods total after discounts to the delivery zones. The order total equals the cart total for the same lines and delivery.
- The adjustment label is the coupon code; the storefront shows it as "Promo code {label}" (cart form, checkout summary with the delivery discount, order page).

## Admin screen

PRI-03 ([#175](https://github.com/DevAgassi/flower-network/issues/175)). Owner and admin manage promotions and codes in the admin app, as described in the [guide](guides/promotions.md). Code: routes [`promotions*`](../../../apps/admin/src/routes/_app/_authed/), components `promotion-*.tsx` in [`components/`](../../../apps/admin/src/components/), helpers in [`promotions/`](../../../apps/admin/src/promotions/), [`server/promotions.functions.ts`](../../../apps/admin/src/server/promotions.functions.ts). It uses only the staff API above.

## Decisions

- One code per cart and order; promotions do not stack.
- Codes only: a promotion without codes is unreachable.
- A code that stopped applying blocks checkout instead of charging the full price to a customer who saw a discount.
- Batch codes are random (about 50 bits); a rate limit of public endpoints is a platform concern.

## Not yet

- Automatic promotions without a code, several promotions on one order, buy-X-get-Y and gifts, translated promotion names.
- Per-customer limits and a "first order" rule: IAM-03 ([#67](https://github.com/DevAgassi/flower-network/issues/67)).
- Re-evaluating promotions when a placed order changes, refunds of discounted orders: ORD-04, PAY-03.

See also: [Calculator](calculator.md), [Journal](journal.md).
