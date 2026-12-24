---
title: Catalog
module: catalog
kind: overview
audience: [developer]
---

# Catalog

What the network sells. **Products** are what a customer sees as one item ("Ecuador rose"); **variants** are the concrete sellable forms with their own SKU ("Ecuador rose, 60 cm"). Stock, prices, carts and orders work only with variants. Products sit in **taxons** of independent **taxonomies** (category trees such as Category and Occasion). **Option types** (Length, Size) with their values tell the variants of a product apart: each variant picks one value of each of the product's option types. A **kit** (bouquet) variant lists its **components** with quantities and says whether it is assembled in advance (`stocked`) or for each order (`made_to_order`). Every sellable variant can carry a **selling price** in the network currency. A product has **photos** in object storage, in display order; the first is the main one.

Roadmap: CAT-01 ([#34](https://github.com/DevAgassi/flower-network/issues/34)), CAT-02 ([#35](https://github.com/DevAgassi/flower-network/issues/35)), CAT-03 ([#36](https://github.com/DevAgassi/flower-network/issues/36)), CAT-06 ([#39](https://github.com/DevAgassi/flower-network/issues/39)), CAT-04 ([#37](https://github.com/DevAgassi/flower-network/issues/37)), CAT-05 ([#38](https://github.com/DevAgassi/flower-network/issues/38)) · [ROADMAP.md](../../../ROADMAP.md)

## Pieces

| Piece                                                                                      | Code                                                                                                                                                                                                           | Reference                                           |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `products`, `product_variants`                                                             | [`catalog.schema.ts`](../../../apps/api/src/catalog/catalog.schema.ts)                                                                                                                                         | [Products and variants](products.md#data)           |
| `/products` endpoints                                                                      | [`products.controller.ts`](../../../apps/api/src/catalog/products.controller.ts), [`catalog.contract.ts`](../../../apps/api/src/catalog/catalog.contract.ts)                                                   | [Products and variants](products.md#api)            |
| `taxonomies`, `taxons`, `product_taxons`                                                   | [`taxonomy.service.ts`](../../../apps/api/src/catalog/taxonomy.service.ts), [`taxonomies.controller.ts`](../../../apps/api/src/catalog/taxonomies.controller.ts)                                               | [Taxonomies](taxonomies.md)                         |
| `option_types`, `option_values`, `product_option_types`, `variant_option_values`           | [`catalog.schema.ts`](../../../apps/api/src/catalog/catalog.schema.ts)                                                                                                                                         | [Options](options.md#data)                          |
| `/option-types`, `/option-values` endpoints, `PUT /products/:id/option-types`              | [`option-types.controller.ts`](../../../apps/api/src/catalog/option-types.controller.ts), [`products.controller.ts`](../../../apps/api/src/catalog/products.controller.ts)                                     | [Options](options.md#api)                           |
| `OptionTypeService`, combination rules                                                     | [`option-types.service.ts`](../../../apps/api/src/catalog/option-types.service.ts), [`option-combination.ts`](../../../apps/api/src/catalog/option-combination.ts)                                             | [Options](options.md#rules)                         |
| `product_variants.kit_type`, `variant_components`, `PUT …/variants/:variantId/composition` | [`catalog.service.ts`](../../../apps/api/src/catalog/catalog.service.ts), [`composition.ts`](../../../apps/api/src/catalog/composition.ts)                                                                     | [Bouquet composition](composition.md)               |
| `prices`, `price` of a variant, money source `catalog`                                     | [`catalog.service.ts`](../../../apps/api/src/catalog/catalog.service.ts)                                                                                                                                       | [Prices](prices.md)                                 |
| `product_media`, `/products/:id/media` endpoints, `ObjectStorage`                          | [`media.service.ts`](../../../apps/api/src/catalog/media.service.ts), [`product-media.controller.ts`](../../../apps/api/src/catalog/product-media.controller.ts), [`storage/`](../../../apps/api/src/storage/) | [Product photos](media.md)                          |
| `CatalogService`, `sellableVariants`                                                       | [`catalog.service.ts`](../../../apps/api/src/catalog/catalog.service.ts)                                                                                                                                       | [Products and variants](products.md#master-variant) |

## Data model

| Table                                                                            | Holds                                                 | Details                           |
| -------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------- |
| `products`, `product_variants`                                                   | what is sold; one master variant each, SKUs, kit type | [Products](products.md#data)      |
| `taxonomies`, `taxons`, `product_taxons`                                         | category trees (`ltree` paths) and product placement  | [Taxonomies](taxonomies.md)       |
| `taxon_photos`                                                                   | the photo of a category                               | [Taxonomies](taxonomies.md#photo) |
| `option_types`, `option_values`, `product_option_types`, `variant_option_values` | what tells variants apart (Length, Size)              | [Options](options.md#data)        |
| `variant_components`                                                             | bouquet recipe: component variant and pieces          | [Composition](composition.md)     |
| `prices`                                                                         | one current selling price per variant                 | [Prices](prices.md)               |
| `product_media`                                                                  | photos in display order                               | [Photos](media.md)                |

## How it fits together

```mermaid
flowchart LR
  admin[Owner / admin] -->|POST, PATCH, DELETE /products| ctl[ProductsController]
  staff[Any staff] -->|GET /products| ctl
  ctl --> svc[CatalogService] --> pg[(products, product_variants)]
  inv[inventory, INV-01] -. variant ids .-> svc
```

- Data: `products`, `product_variants`, `taxonomies`, `taxons`, `product_taxons`, `option_types`, `option_values`, `product_option_types`, `variant_option_values`, `variant_components`, `prices`, `product_media`, `taxon_photos`. Only this module reads or writes them; other modules call `CatalogService` (methods are added with their first consumer: `variantSummaries` — SKU and product name by variant id, soft-deleted included — for inventory; `assertStockable` — live, sellable, not `made_to_order` variants only, `400` otherwise — for goods receipts; `sellingPrices` — current selling price by variant id — for pricing; `madeToOrderKitsUsing` — for the availability list).
- Public reads: `StorefrontCatalogService` (exported) serves the read-only `GET /storefront/*` queries; `StorefrontController` lives in the composition module `apps/api/src/storefront/` (STF-01, STF-02, [Storefront](../storefront/README.md)). `CatalogService.madeToOrderKitsUsing` (ids of `made_to_order` kits using given components) serves inventory's availability list.
- Events: `catalog.media.deleted` (a photo was deleted; its object is removed from S3 by the handler `catalog-media-object-cleanup`, see [Product photos](media.md#deleting-a-photo)); `catalog.taxon-photo.deleted` (the photo of a category was replaced or deleted; handler `catalog-taxon-photo-object-cleanup`, see [Taxonomies](taxonomies.md#photo)).

## Guides

- [Manage products](guides/products.md): owner and admin.
- [Manage categories](guides/categories.md): owner and admin.
- [Manage options](guides/options.md): owner and admin.
- [Set up bouquets](guides/bouquets.md): owner and admin.
- [Set prices](guides/prices.md): owner and admin.
- [Manage product photos](guides/photos.md): owner and admin.

## Journal

Problems and their solutions: [journal.md](journal.md).
