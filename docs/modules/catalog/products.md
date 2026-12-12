---
title: Products and variants
module: catalog
kind: reference
audience: [developer]
---

# Products and variants

Issue: [#34](https://github.com/DevAgassi/flower-network/issues/34).

## Data

**`products`** — `id` (UUIDv7), `name`, `slug`, `description`, `status` (`draft` / `active`), `public_metadata`, `private_metadata`, `created_at`, `updated_at`, `deleted_at`.

**`product_variants`** — `id`, `product_id`, `sku`, `is_master`, `position`, `public_metadata`, `private_metadata`, `created_at`, `updated_at`, `deleted_at`.

| Rule                                                  | Enforced by                                                |
| ----------------------------------------------------- | ---------------------------------------------------------- |
| Slug is lowercase `a-z 0-9` with single hyphens       | check constraint + contract                                |
| SKU is uppercase `A–Z 0–9 . _ -`, up to 64 characters | check constraint; the contract uppercases what it receives |
| Slug and SKU unique among **not deleted** rows        | partial unique indexes `WHERE deleted_at IS NULL`          |
| One master variant per product                        | partial unique index on `product_id WHERE is_master`       |

- `draft` products are being prepared and are not shown to customers; `active` ones are on sale.
- `public_metadata` is for the storefront and integrations, `private_metadata` for internal data ([database conventions](../platform/database.md#conventions)). `PATCH` replaces the whole object.

## Master variant

Every product is created **with exactly one master variant** (in the same transaction; the SKU in `POST /products` is the master's).

```ts
sellableVariants(product.variants);
// no other variants → [master]          a vase
// with variants     → [50 cm, 60 cm]    the master is not sold
```

The API returns the result as `sellableVariantIds`. Stock, prices and carts must use this function instead of re-implementing the rule. A non-master variant also carries one value of each option type of its product, and the master carries none ([options](options.md)). A product without option types has variants that differ by SKU and position only.

## Soft delete

`DELETE` sets `deleted_at` instead of removing rows ([database conventions](../platform/database.md#conventions)): orders and stock movements keep pointing at them.

- Deleting a product deletes its variants too, in one transaction.
- The master is deleted only together with its product (`400` otherwise).
- Deleted rows disappear from the API (`404`), and their slug and SKU can be used again.

## API

| Endpoint                                   | Permission       | Response                               |
| ------------------------------------------ | ---------------- | -------------------------------------- |
| `GET /products`                            | session          | `200 { items, nextCursor }`            |
| `GET /products/:id`                        | session          | `200 Product`, `404`                   |
| `POST /products`                           | `catalog:manage` | `201 Product`; `409` slug or SKU taken |
| `PATCH /products/:id`                      | `catalog:manage` | `200 Product`; `404`, `409`            |
| `DELETE /products/:id`                     | `catalog:manage` | `204`                                  |
| `PUT /products/:id/option-types`           | `catalog:manage` | `200 Product`; `400`, `404`, `409`     |
| `POST /products/:id/variants`              | `catalog:manage` | `201 Variant`; `400`, `409`            |
| `PATCH /products/:id/variants/:variantId`  | `catalog:manage` | `200 Variant`; `400`, `404`, `409`     |
| `DELETE /products/:id/variants/:variantId` | `catalog:manage` | `204`; `400` for the master            |

- `GET /products` — newest first, [cursor pagination](../platform/api-contract.md#pagination) (`limit` 1–200, default 50; `cursor`), `status` filter, `q` searches names and SKUs (case-insensitive, `%` and `_` are literal), `kitType` (`none | stocked | made_to_order`) returns products with at least one live variant of that kit type (the assembly kit picker uses it), `taxonId` returns products in that taxon or any of its descendants ([taxonomies](taxonomies.md)).
- Every variant carries `price` (minor units as a string, or `null`); `POST /products`, `POST …/variants` and `PATCH …/variants/:variantId` accept it. Rules: [Prices](prices.md).
- Every product carries `taxonIds`; `PUT /products/:id/taxons { taxonIds }` replaces them.
- Every product carries `optionTypeIds` (in product order); `PUT /products/:id/option-types { optionTypeIds }` replaces them. Every variant carries `optionValueIds` (empty for the master). Variant requests accept `optionValueIds`. Rules, errors and locking: [Option types and values](options.md).
- Every variant carries `kitType` and `components` (its bouquet recipe); `PUT /products/:id/variants/:variantId/composition` replaces them. A variant or product used as a component of a live kit cannot be deleted, and a product whose master is a kit or a component cannot get more variants (`409`). Rules: [Bouquet composition](composition.md).
- Every product carries `media` (its photos in display order, each `{ id, url, width, height, alt, variantId, position }`); the first is the main photo, shown as the thumbnail in the admin list. Photos are changed through `/products/:id/media`: [Product photos](media.md). Deleting a variant moves its photos to the product level.
- `PATCH /products/:id` also takes `translations` (`name`, `description` per locale); single-product responses return it, the `GET /products` list does not. Rules: [Content translations](../platform/localization.md#content-translations).
- Every staff member reads the catalog (florists sell from it); owner and admin manage it ([roles](../identity/roles.md#permission-matrix)).
- `409` comes from the pre-check with a readable message, or from the unique index when two requests race.

```json
POST /products
{ "name": "Ecuador rose", "slug": "ecuador-rose", "sku": "rose-ecu", "status": "draft" }
→ 201 { "id": "…", "variants": [{ "sku": "ROSE-ECU", "isMaster": true, … }], "sellableVariantIds": ["…"] }
```

## Not yet

Barcodes (POS). The public storefront API exists since STF-01: [Storefront](../storefront/README.md#api).
