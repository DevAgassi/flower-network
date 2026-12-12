---
title: Prices
module: catalog
kind: reference
audience: [developer]
---

# Prices

The selling price of a variant: what a customer pays for one piece before discounts. Issue: [#37](https://github.com/DevAgassi/flower-network/issues/37). Purchase costs are a different fact and live in procurement and inventory ([goods receipts](../procurement/README.md)).

## Data

**`prices`** ([`catalog.schema.ts`](../../../apps/api/src/catalog/catalog.schema.ts)) — `id` (UUIDv7), `variant_id` (unique, FK `product_variants`), `amount`, `created_at`, `updated_at`. Migration `0018`.

| Rule                                    | Enforced by                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------ |
| One current price per variant           | unique index `prices_variant_id_unique`                                        |
| `amount > 0`, at most `MAX_MONEY_INPUT` | check constraint `prices_amount_positive` + contract                           |
| Only sellable variants carry a price    | `CatalogService` under the product lock; `db:verify` `prices_only_on_sellable` |

- `amount` is `bigint` in **minor units of the network currency** ([network settings](../platform/settings.md)). There is no `currency` column: one network has one currency.
- No history: an order line keeps its own snapshot of the price (see [orders](../orders/README.md)).
- A soft-deleted variant keeps its row; it is never returned.

## Rules

- A price is optional. A variant without one is a valid catalog entry; the storefront hides it ([Storefront](../storefront/README.md#visibility)) and the cart will treat it as not for sale (CRT-01). `sellableVariantIds` does not look at prices.
- Only a [sellable variant](products.md#master-variant) carries a price. Pricing a master whose product has other live variants is `400`.
- Adding the first non-master variant deletes the master's price in the same transaction (the master stops being sold). Deleting the last non-master variant makes the master sellable again **without** a price: an old price never comes back silently.
- Kits (bouquets) have their own price; it is not computed from their components ([composition](composition.md)).
- Every price write runs in the variant transaction after `lockProduct` (`FOR UPDATE` on the product row), so "is this variant sellable?" cannot change between the check and the write. The write is an upsert on `variant_id`.

## API

There is no separate endpoint: the price is a field of the variant.

| Request                                   | `price`                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------- |
| `Variant` in every response               | `MoneyAmount` string or `null`                                            |
| `POST /products`                          | optional: the master's price                                              |
| `POST /products/:id/variants`             | optional: the new variant's price; the master's price is removed          |
| `PATCH /products/:id/variants/:variantId` | optional: a new price, or `null` to remove it; `400` on a master not sold |

Input is a positive integer string in minor units, at most `MAX_MONEY_INPUT` ([money in the API](../platform/api-contract.md)); `"0"`, negatives, fractions and larger values are `400`. Writing needs `catalog:manage` (owner, admin); every staff member reads prices.

```json
PATCH /products/…/variants/…
{ "price": "125000" }
→ 200 { "id": "…", "sku": "ROSE-ECU-60", "price": "125000", … }
```

## Currency lock

`CatalogService` registers the money source `catalog` ("any row in `prices`?") with `MoneySourceRegistry` in `onModuleInit`. Once one price exists, the network currency cannot change ([currency lock](../platform/settings.md#currency-lock)). The check counts every row, including rows of soft-deleted variants and products: deleting priced products does not unlock the currency; only removing the prices themselves (`price: null`) before deleting would.

## For other modules

`CatalogService.sellingPrices(variantIds, db?)` returns a `Map<variantId, bigint>` of current selling prices in one query. Only live variants of live products with a price appear; unknown, deleted and unpriced ids are absent. The product status is not checked (visibility is the storefront's job). Pass a transaction as `db` to read inside it. Used by [`PriceCalculator`](../pricing/calculator.md).

## Not yet

- Price lists, prices per location or channel, compare-at ("old") prices, price history.
- A "products without a price" filter in `GET /products`.
