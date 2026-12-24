---
title: Bouquet composition
module: catalog
kind: reference
audience: [developer]
---

# Bouquet composition

What a bouquet is made of and how it is made. A **kit** is a variant built from other variants (its **components**), each with a quantity in pieces. The kit type says whether the bouquet is assembled in advance and holds stock (`stocked`) or is assembled for each order (`made_to_order`). Issue: [#39](https://github.com/DevAgassi/flower-network/issues/39).

The recipe is read by later features: [bouquet assembly](../inventory/assemblies.md) (INV-06, [#47](https://github.com/DevAgassi/flower-network/issues/47)) consumes the components of a `stocked` kit; [availability per location](../inventory/availability.md) (INV-07, [#51](https://github.com/DevAgassi/flower-network/issues/51)) computes a `made_to_order` kit as `min(floor(available(component) / qty))`.

## Data

Code: [`catalog.schema.ts`](../../../apps/api/src/catalog/catalog.schema.ts), migration [`0015_catalog_variant_components.sql`](../../../apps/api/drizzle/0015_catalog_variant_components.sql).

**`product_variants.kit_type`** — enum `kit_type`, default `none`:

| Value           | Meaning                                                                                                                |
| --------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `none`          | An ordinary item. No components.                                                                                       |
| `stocked`       | Assembled in advance; holds its own stock. Assembly is a separate document ([assemblies](../inventory/assemblies.md)). |
| `made_to_order` | Assembled for each order; holds no stock, its availability is computed from its components.                            |

**`variant_components`** — the recipe, one row per component. `kit_variant_id` (FK), `component_variant_id` (FK), `qty` (pieces), `position` (order in the recipe).

| Constraint or index                                    | Purpose                                                      |
| ------------------------------------------------------ | ------------------------------------------------------------ |
| primary key (`kit_variant_id`, `component_variant_id`) | a component appears once per kit                             |
| check `qty between 1 and 1000`                         | whole pieces, a sane upper bound                             |
| check `kit_variant_id <> component_variant_id`         | a kit is never its own component                             |
| index on `component_variant_id`                        | find the kits that use a variant (delete and nesting guards) |
| foreign keys, `ON DELETE NO ACTION`                    | variants are soft-deleted, never removed by the cascade      |

Rows of a deleted kit stay: history (orders, assembly documents) may still need the recipe that was in force.

## Rules

| Rule                                                                                                                                                                                     | Enforced by                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `kitType = none` ⇔ no components; a kit has 1…50 components                                                                                                                              | `assertValidComposition` ([`composition.ts`](../../../apps/api/src/catalog/composition.ts)), `400` |
| No duplicate components; the kit is not its own component; `qty` 1…1000                                                                                                                  | `assertValidComposition` and the contract, `400`                                                   |
| Kit and components are live variants of live products and **sellable** (`sellableVariants`: not a master of a product with other variants); clearing a recipe (`none`) is always allowed | `CatalogService.setComposition`, `400` listing the ids                                             |
| **No nesting:** a component has `kit_type = none`                                                                                                                                        | `setComposition`, `400`                                                                            |
| **No nesting:** a variant used as a component of a live kit cannot become a kit                                                                                                          | `setComposition`, `409`                                                                            |
| A variant that is a component of a live kit cannot be deleted; nor can a product whose variant is a component of a live kit of another product                                           | `removeVariant`, `remove`, `409` naming the kits                                                   |
| A variant cannot be added to a product whose master is a kit or a component (the master would stop being sellable)                                                                       | `addVariant`, `409`                                                                                |
| A `made_to_order` variant cannot hold stock: goods receipts refuse it                                                                                                                    | `assertStockable`, `400`                                                                           |
| Draft products may be components (wraps, ribbons are not shown to customers)                                                                                                             | no check on `status`                                                                               |

Not checked: switching a `stocked` kit to `made_to_order` while it still has stock. The catalog does not read inventory tables. Assembly refuses a kit that is no longer `stocked` (`assertAssemblable`, `400`); the existing stock stays, and [availability](../inventory/availability.md) ignores it: a `made_to_order` kit is computed from its components only.

## Concurrency

- `PUT …/composition` locks, in one query ordered by id, the kit's product and the products of all components `FOR UPDATE`. Two composition writes always take their locks in the same order, so they cannot deadlock.
- Variant create, update and delete and product delete already lock their product `FOR UPDATE` (see [options](options.md#concurrency)). A component cannot be deleted, or its product given a second variant, while a recipe that uses it is being written, and the other way round.

## API

| Endpoint                                               | Permission       | Response                                                                                 |
| ------------------------------------------------------ | ---------------- | ---------------------------------------------------------------------------------------- |
| `PUT /products/:id/variants/:variantId/composition`    | `catalog:manage` | `200 Variant`; `400` invalid recipe or variants; `404` product or variant; `409` nesting |
| `GET /products`, `GET /products/:id`                   | session          | every `Variant` carries `kitType` and `components`                                       |
| `DELETE /products/:id`, `DELETE …/variants/:variantId` | `catalog:manage` | `409` when a variant is a component of a live kit                                        |
| `POST /products/:id/variants`                          | `catalog:manage` | `409` when the master is a kit or a component                                            |

- The PUT replaces the whole recipe: `kitType` and the full list of components. `{ "kitType": "none", "components": [] }` clears it.
- `Variant.components` is `[{ variantId, sku, productName, qty }]` in recipe order; it is empty for `none`.
- The storefront shows the recipe to customers without ids, SKUs and prices: `components` of [`GET /storefront/products/{slug}`](../storefront/README.md#api) (STF-07). Everything put into a recipe, wrapping included, is therefore public.
- Owner and admin manage; every staff member reads ([roles](../identity/roles.md#permission-matrix)).

```json
PUT /products/:id/variants/:variantId/composition
{
  "kitType": "made_to_order",
  "components": [
    { "variantId": "<rose 60 cm id>", "qty": 15 },
    { "variantId": "<eucalyptus id>", "qty": 5 },
    { "variantId": "<kraft wrap id>", "qty": 1 }
  ]
}
```

## Not yet

- Assembly of `stocked` kits is done: [assemblies](../inventory/assemblies.md).
- Free-form bouquets at the POS (POS-04, [#71](https://github.com/DevAgassi/flower-network/issues/71)): the order line keeps its own components.
- Nested kits, substitutes ("any 5 green stems"), recipes of one size derived from another.
- Prices and costs computed from components (price is CAT-04, cost comes from assembly, see [assemblies](../inventory/assemblies.md#cost-of-a-bouquet)).
- Outbox events.
