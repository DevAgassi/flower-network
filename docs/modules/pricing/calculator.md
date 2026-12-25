---
title: Price calculator
module: pricing
kind: reference
audience: [developer]
---

# Price calculator

How `PriceCalculator` and the pure `calculatePrice` turn lines and adjustments into totals. Issue: [#83](https://github.com/DevAgassi/flower-network/issues/83). Code: [`price-calculation.ts`](../../../apps/api/src/pricing/price-calculation.ts), [`price-calculator.service.ts`](../../../apps/api/src/pricing/price-calculator.service.ts).

## Input

**Line** (`PricedLine`): `key` (the caller's id, unique in one input), `variantId`, `qty` (positive integer), `unitPrice` (`bigint`, `> 0`).

**Adjustment** (`AdjustmentInput`): a signed `amount` (negative is a discount, positive a charge), a `source`, an optional `sourceId`, a `label` and a `target`.

| Target                      | Changes                 |
| --------------------------- | ----------------------- |
| `{ kind: 'line', lineKey }` | one line                |
| `{ kind: 'order' }`         | the whole order's items |
| `{ kind: 'shipment' }`      | the delivery            |

| Source      | Sign rule                        | Target rule     |
| ----------- | -------------------------------- | --------------- |
| `promotion` | amount `< 0`                     | any             |
| `shipping`  | amount `≥ 0` (the delivery cost) | `shipment` only |
| `manual`    | amount `≠ 0`                     | any             |

The counter produces `manual` adjustments (POS-06): [`manual-adjustments.ts`](../../../apps/api/src/pricing/manual-adjustments.ts) turns discounts and florist fees into them ([Discounts, fees and promo codes](../pos/discounts.md)). Fields a caller adds to an adjustment, such as its `reason`, come back with it.

The sources match `order_adjustments.source_type` ([Orders](../orders/orders.md#tables)).

## Totals

| Total             | Formula                                                               |
| ----------------- | --------------------------------------------------------------------- |
| line `amount`     | `unitPrice × qty`                                                     |
| line `total`      | `amount + Σ applied line adjustments` (`≥ 0`)                         |
| `itemTotal`       | `Σ line amount`                                                       |
| `shipmentTotal`   | `Σ shipping adjustments`: the delivery cost before shipping discounts |
| `promoTotal`      | `Σ applied promotion adjustments` on every level (`≤ 0`)              |
| `adjustmentTotal` | `Σ applied non-shipping adjustments` (promotion + manual)             |
| `total`           | `itemTotal + shipmentTotal + adjustmentTotal` (`≥ 0`)                 |

These are the numbers orders store: placement writes them from `quote`, and `OrderUpdater` (ORD-06) recomputes them with `calculatePrice` (through `recalculateOrder`, snapshot prices and each adjustment's requested amount). Lines and adjustments come back in input order; each adjustment has the applied `amount` and the `requestedAmount`.

## Clamping

A discount never takes a line, the order or the shipment below zero; the applied part is returned as `amount`.

| Target   | Discounts are limited by                                                             | Example                                                                |
| -------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| line     | line `amount` + charges on that line                                                 | 500 off a 300 line: applied -300, line total 0                         |
| order    | `Σ line total` (after line discounts) + charges on the order, never the delivery fee | 1000 off an order of 800 items + 150 delivery: applied -800, total 150 |
| shipment | `Σ shipping costs` + charges on the shipment                                         | "free delivery" is the negative of the cost, never more                |

Order of application: line targets first, then the order target (its base is the lines after their discounts), the shipment independently. Within one target, charges are added first, then discounts are applied in input order, so the earlier discount wins when the base runs out. The result does not depend on how charges and discounts are interleaved.

## Validation

`calculatePrice` throws a plain `Error` (500, a caller bug, not a user error) for: an empty or duplicate line key, `qty` not a positive integer, `unitPrice ≤ 0`, an adjustment without a label or without a `bigint` amount, an adjustment targeting an unknown line (including an unpriced one), a `promotion` with amount `≥ 0`, a `shipping` adjustment with a negative amount or a non-shipment target, a `manual` adjustment of zero, an unknown source, and any sum beyond the PostgreSQL `bigint` limit. User-facing checks (quantity limits, eligibility) belong to the callers.

## Quote and calculate

- `quote({ lines, adjustments? }, db?)`: lines carry `key`, `variantId`, `qty`. It reads current prices with [`CatalogService.sellingPrices`](../catalog/prices.md#for-other-modules) and calls `calculatePrice`. Returns the breakdown plus `unpriced`.
- `calculate(lines, adjustments?)`: for lines whose prices the caller already holds (for example an order's snapshot). No I/O, not async.

`unpriced` lists the keys of lines whose variant has no selling price or is deleted. Such lines are left out of every total. The caller decides: the cart shows the line as unavailable, an order refuses. An adjustment aimed at an unpriced line throws.

Pass the caller's transaction as `db` to read prices inside it (orders do this in their locked transaction).

```ts
const quote = await this.prices.quote(
  {
    lines: [{ key: item.id, variantId: item.variantId, qty: item.qty }],
    adjustments: [
      {
        source: 'shipping',
        sourceId: rate.id,
        label: 'Courier delivery',
        target: { kind: 'shipment' },
        amount: rate.cost,
      },
    ],
  },
  tx,
);
if (quote.unpriced.length) throw new BadRequestException('Not for sale');
```

## Limits

- No rounding: inputs are integers in minor units and nothing is divided here. Percentage discounts and their rounding live in the [promotion engine](promotions.md#actions) (PRI-02), which hands the calculator ready amounts.
- No I/O in `calculatePrice`: same input, same numbers.
- A sum above `9223372036854775807` (PostgreSQL `bigint`) throws.
- No HTTP endpoints: `openapi.json` does not change.
