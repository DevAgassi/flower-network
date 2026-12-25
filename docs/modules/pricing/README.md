---
title: Pricing
module: pricing
kind: overview
audience: [developer]
---

# Pricing

The one place that turns cart or order lines and adjustments into money totals. Sums are computed only here (rule §8.8, [CLAUDE.md](../../../CLAUDE.md)), so the cart and the order show identical numbers for identical input. The calculator is an internal service; promotions (PRI-02) add tables, a staff API and cart coupon routes.

Staff manage promotions in the admin ([guide](guides/promotions.md), PRI-03).

Roadmap: PRI-01 ([#83](https://github.com/DevAgassi/flower-network/issues/83)); PRI-02 ([#84](https://github.com/DevAgassi/flower-network/issues/84)), PRI-03 ([#175](https://github.com/DevAgassi/flower-network/issues/175)) in [ROADMAP.md](../../../ROADMAP.md)

## Data model

The calculator has no tables. Promotions add five ([details](promotions.md)): `promotions`, `promotion_rules` (conditions: amount, product, taxon, store), `promotion_actions` (discount on the order or on lines, free delivery), `coupon_codes`, `promotion_redemptions`. The amounts it computes are stored by [orders](../orders/orders.md#tables) in `order_items`, `order_adjustments` and the order's totals.

## Pieces

| Piece                                                                                            | Code                                                                                       | Reference                                        |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| `calculatePrice`: pure totals and clamping                                                       | [`price-calculation.ts`](../../../apps/api/src/pricing/price-calculation.ts)               | [Calculator](calculator.md#totals)               |
| `PriceCalculator`: `quote` (reads prices), `calculate`                                           | [`price-calculator.service.ts`](../../../apps/api/src/pricing/price-calculator.service.ts) | [Calculator](calculator.md#quote-and-calculate)  |
| `PricingModule` (exports `PriceCalculator`)                                                      | [`pricing.module.ts`](../../../apps/api/src/pricing/pricing.module.ts)                     | [Calculator](calculator.md)                      |
| `Promotions`, `PromotionsAdmin`, `promotion-engine.ts`: promotions, rules, actions, coupon codes | [`promotions.service.ts`](../../../apps/api/src/pricing/promotions.service.ts)             | [Promotions](promotions.md)                      |
| `CatalogService.sellingPrices`                                                                   | [`catalog.service.ts`](../../../apps/api/src/catalog/catalog.service.ts)                   | [Prices](../catalog/prices.md#for-other-modules) |

Tests: [`price-calculation.spec.ts`](../../../apps/api/src/pricing/price-calculation.spec.ts), [`price-calculator.service.spec.ts`](../../../apps/api/src/pricing/price-calculator.service.spec.ts), [`pricing.e2e-spec.ts`](../../../apps/api/test/pricing.e2e-spec.ts).

## How it fits together

```mermaid
flowchart LR
  cart[cart, CRT-01] -->|quote| pc[PriceCalculator]
  ord[orders OrderUpdater, ORD-06] -->|calculatePrice| pc
  pc -->|sellingPrices| cat[CatalogService]
  pc --> calc["calculatePrice (pure)"]
  promo[Promotions, PRI-02] -->|promotion adjustments| cart
  ful[fulfillment, FUL-02] -. shipping adjustment .-> cart
```

- The cart (CRT-01) calls `quote` to show a total; orders write the first one at placement, and `OrderUpdater` (ORD-06) later recomputes it with `calculatePrice` via `recalculateOrder`, from the snapshot prices.
- Unit prices come from the catalog. Adjustments are given by the caller: [Promotions](promotions.md) (PRI-02) produce `promotion` adjustments, FUL-02 gives the cost of the selected shipping rate as a `shipping` adjustment, the counter gives `manual` ones for discounts and florist fees ([POS-06](../pos/discounts.md)).

## Rules

- All money is `bigint` in minor units of the network currency. No rounding and no I/O in the calculation.
- `total = itemTotal + shipmentTotal + adjustmentTotal`; no line, order or shipment total is below zero.
- A discount is clamped to what is left of its base; the applied and the requested amounts are both returned. An order-level discount never reduces the delivery fee.
- A variant without a selling price is reported in `unpriced` and left out of the totals.
- Impossible input is a caller bug: a plain `Error` (500).

Details: [Price calculator](calculator.md).

## Not yet

- Automatic promotions, per-customer limits: [Promotions](promotions.md#not-yet).
- Delivery zones and rates: done in [Fulfillment](../fulfillment/delivery-zones.md) (FUL-02).
- Storing totals and adjustments (`orders` columns, `order_adjustments`): done in ORD-01 and ORD-06 ([Orders](../orders/order-states.md#orderupdater)).
- Taxes (prices are tax-inclusive), price lists per location or channel, multi-currency.
- Spreading an order-level discount over lines (partial refunds): ORD-04, PAY-03.

See also: [Journal](journal.md).
