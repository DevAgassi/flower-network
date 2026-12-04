---
title: Option types and values
module: catalog
kind: reference
audience: [developer]
---

# Option types and values

The axes a product varies by (Length, Size) and the choices on them (60 cm, M). Issue: [#36](https://github.com/DevAgassi/flower-network/issues/36).

Decisions by the owner (2026-11-28):

- Only options. Descriptive attributes (country, care) stay in `publicMetadata`; colour can be a taxonomy ([taxonomies](taxonomies.md)).
- Strict add rule: a product gets a new option type only while it has no non-master variants.

## Data

Code: [`catalog.schema.ts`](../../../apps/api/src/catalog/catalog.schema.ts), migration [`0007_catalog_option_types.sql`](../../../apps/api/drizzle/0007_catalog_option_types.sql).

**`option_types`** — shared across the catalog. `id` (UUIDv7), `name` (up to 100), `slug` (up to 100), `position`, `created_at`, `updated_at`, `deleted_at`.

**`option_values`** — `id`, `option_type_id` (FK), `name`, `slug`, `position`, `created_at`, `updated_at`, `deleted_at`.

**`product_option_types`** — which types a product varies by. Primary key (`product_id`, `option_type_id`), `position` (order of the choices on the product).

**`variant_option_values`** — the combination of a variant. Primary key (`variant_id`, `option_value_id`).

| Constraint or index                                  | Table                   | Purpose                                             |
| ---------------------------------------------------- | ----------------------- | --------------------------------------------------- |
| check `slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`            | types and values        | lowercase slug with single hyphens                  |
| unique `slug WHERE deleted_at IS NULL`               | `option_types`          | slug unique among live types                        |
| unique (`option_type_id`, `slug`) `WHERE deleted_at` | `option_values`         | slug unique within a type among live values         |
| index on `option_type_id`                            | `option_values`         | list the values of a type                           |
| index on `option_type_id`                            | `product_option_types`  | find the products that use a type                   |
| index on `option_value_id`                           | `variant_option_values` | find the variants that use a value                  |
| foreign keys, `ON DELETE NO ACTION`                  | all four                | rows are soft-deleted, never removed by the cascade |

## Rules

| Rule                                                                                                                | Enforced by                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| A non-master variant has exactly one value of each option type of its product, no more, no less, none foreign       | `assertValidCombination` ([`option-combination.ts`](../../../apps/api/src/catalog/option-combination.ts)), `400` |
| No two live non-master variants of a product have the same combination                                              | pre-check in `CatalogService` under the product lock, `409`                                                      |
| The master variant has no option values                                                                             | `400` when an update gives it some; creation never sets them                                                     |
| An option type is added to a product only while it has no live non-master variants                                  | `CatalogService.setOptionTypes`, `409`; the message says to delete the variants first                            |
| Removing an option type strips its values from the variants; it is refused when two variants would end up identical | `setOptionTypes` with `collidesWithout`, `409`                                                                   |
| Removing **all** option types is allowed; the variants stay and differ by SKU only (as before CAT-03)               | `setOptionTypes` skips the collision check when no type is left                                                  |
| An option value used by a live variant of a live product cannot be deleted                                          | `OptionTypeService.removeValue`, `409`                                                                           |
| An option type used by a live product cannot be deleted; deleting an unused type deletes its values too             | `OptionTypeService.removeType`, `409`                                                                            |
| Slug of a type is unique among live types; slug of a value is unique within its type                                | pre-check plus the partial unique indexes (a race ends in `409` too)                                             |
| A product lists an option type at most once, and only live types                                                    | `400` `Duplicate option types` / `Unknown option type`                                                           |

The uniqueness of a combination has no database index: it spans several rows of `variant_option_values`, so it is checked under a lock (next section).

## Concurrency

- Variant create, update and delete, `PUT /products/:id/option-types` and product delete first lock the product row `FOR UPDATE`. Writes to one product's variants and option types are serialized, so the "complete and unique" checks cannot race.
- Inside those writes, the option types and values they reference are read `FOR SHARE`. A type or value cannot be deleted under them.
- `DELETE /option-types/:id` and `DELETE /option-values/:id` lock the option row `FOR UPDATE`, then look for live users. Creating a value takes a shared lock on its type.
- Lock order is always product, then option rows, so there is no deadlock. The deletes lock only an option row.

## API

| Endpoint                                  | Permission       | Response                                                                                     |
| ----------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------- |
| `GET /option-types`                       | session          | `200 OptionType[]` with `values`, by position                                                |
| `POST /option-types`                      | `catalog:manage` | `201 OptionType`; `400`; `409` slug taken                                                    |
| `PATCH /option-types/:id`                 | `catalog:manage` | `200 OptionType`; `400`, `404`, `409`                                                        |
| `DELETE /option-types/:id`                | `catalog:manage` | `204`; `404`; `409` used by a product                                                        |
| `POST /option-types/:id/values`           | `catalog:manage` | `201 OptionValue`; `400`, `404`; `409` slug taken in the type                                |
| `PATCH /option-values/:id`                | `catalog:manage` | `200 OptionValue`; `400`, `404`, `409`                                                       |
| `DELETE /option-values/:id`               | `catalog:manage` | `204`; `404`; `409` used by a variant                                                        |
| `PUT /products/:id/option-types`          | `catalog:manage` | `200 Product`; `400` unknown or duplicate type; `404`; `409` add with variants, or collision |
| `POST /products/:id/variants`             | `catalog:manage` | `201 Variant`; `400` incomplete or foreign values; `409` SKU or combination taken            |
| `PATCH /products/:id/variants/:variantId` | `catalog:manage` | `200 Variant`; `400`, `404`, `409`                                                           |

- Every staff member reads the list; owner and admin manage ([roles](../identity/roles.md#permission-matrix)).
- The list is small, so it is not paginated (like taxonomies).
- `OptionType` is `{ id, name, slug, position, values }`; `OptionValue` is `{ id, optionTypeId, name, slug, position }`.
- `PATCH /option-types/:id` and `PATCH /option-values/:id` take `translations` (`name` per locale); `OptionType`, its `values` and `OptionValue` return it. Rules: [Content translations](../platform/localization.md#content-translations).
- `Product.optionTypeIds` lists the product's option types in product order.
- `Variant.optionValueIds` has one value per option type of the product, ordered like the product's option types; it is empty for the master.
- Variant requests take `optionValueIds` (up to 20). On update, omitting it keeps the combination and sending it replaces the combination.
- `PUT /products/:id/option-types { optionTypeIds }` replaces the list; the order sent is the product order.

```json
PUT /products/:id/option-types
{ "optionTypeIds": ["<length id>"] }

POST /products/:id/variants
{ "sku": "ROSE-ECU-60", "optionValueIds": ["<60 cm id>"] }
```

## Not yet

- Typed properties of products.
- Generating variants from all combinations and automatic SKUs.
- Filtering by option value (STF-01) and by availability in a store (STF-02) is done: [Storefront](../storefront/README.md#api).
- Prices per variant (CAT-04) and photos per option value (CAT-05).
