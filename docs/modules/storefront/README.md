---
title: Storefront catalog pages
module: storefront
kind: reference
audience: [developer]
---

# Storefront catalog pages

What a customer sees of the catalog: category and product pages, search, option filters, sitemap. A public read-only API in the catalog module, and the pages in [`apps/web`](../../apps/web.md).

Roadmap: STF-01 ([#52](https://github.com/DevAgassi/flower-network/issues/52)) in [ROADMAP.md](../../../ROADMAP.md) · Code: `storefront.*` in [`apps/api/src/catalog/`](../../../apps/api/src/catalog/), [`apps/web/src/`](../../../apps/web/src/) (`catalog/`, `seo/`, `routes/$locale/`)

## Visibility

A **storefront variant** is a live, sellable ([`sellableVariants`](../catalog/products.md#master-variant): the non-master variants, or the master when there are none), priced variant of a live product with status `active`. A product is visible with at least one storefront variant. Draft and deleted products, unpriced products and products whose only priced variant is a hidden master are absent from lists and answer `404`.

## API

All endpoints are `@Public()` (tag `storefront`). Code: [`storefront.controller.ts`](../../../apps/api/src/catalog/storefront.controller.ts), [`storefront.service.ts`](../../../apps/api/src/catalog/storefront.service.ts), [`storefront.contract.ts`](../../../apps/api/src/catalog/storefront.contract.ts).

`locale` is the [content locale query parameter](../platform/localization.md#the-locale-query-parameter): missing or unsupported means base content, never an error. Names, descriptions and alt texts fall back per field.

| Endpoint                          | Returns                                                                                                                                                                                                                                                        |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /storefront/taxonomies`      | Every live taxonomy in position order, each with its live taxons depth-first: `id`, `parentId`, `slug`, `path`, `name`, `position`, `depth`.                                                                                                                   |
| `GET /storefront/option-types`    | Live option types in position order with live values: `id`, `slug`, `name`.                                                                                                                                                                                    |
| `GET /storefront/products`        | Cursor page of visible products, newest first: `id`, `slug`, `name`, `image` (first photo: `url`, `width`, `height`, `alt`, or null), `priceMin`, `priceMax` (money strings, over all storefront variants, not only the ones an option filter matched).        |
| `GET /storefront/products/{slug}` | One product: `id`, `slug`, `name`, `description`, `media`, `optionTypes` (only types and values used by its storefront variants), `variants` (`id`, `sku`, `kitType`, `optionValueIds` in type order, `price`), `taxons`, `updatedAt`. `404` when not visible. |
| `GET /storefront/sitemap`         | Cursor page of visible products: `id`, `slug`, `updatedAt`. `limit` 1–1000, default 1000.                                                                                                                                                                      |

`GET /storefront/products` query:

- `limit`, `cursor`: cursor pagination ([API contract](../platform/api-contract.md)).
- `taxonId`: the taxon and its subtree (`ltree <@`, shared helper `inTaxonSubtree`). An unknown id is `400`.
- `optionValueIds`: comma-separated, 1–20. A product matches when ONE of its storefront variants has, for every option type named, one of the given values: OR inside a type, AND across types. Unknown or deleted ids (or values of a deleted type) are ignored; when every id is, the page is empty rather than unfiltered.
- `q`: 2–100 characters, case-insensitive match on the name in the requested locale (translated or base). `%` and `_` are literal (`likePattern`, shared with the staff list).

The product `taxons` list holds `id`, `taxonomyId`, `taxonomySlug`, `path`, `name` of live taxons of live taxonomies. Product `media` items: `id`, `url`, `width`, `height`, `alt`, `variantId`; photos bound to a variant that is not a storefront variant (a hidden master, an unpriced variant) are left out.

Tests: [`storefront.spec.ts`](../../../apps/api/src/catalog/storefront.spec.ts), [`storefront.e2e-spec.ts`](../../../apps/api/test/storefront.e2e-spec.ts).

## Pages

Every page lives under `/{locale}/`, where `locale` is exactly a value of `LOCALES` (anything else is `404`). `/` redirects (302) to the preferred locale: cookie, `Accept-Language`, network default, `DEFAULT_LOCALE` ([Localization](../platform/localization.md#choosing-the-locale)).

| URL                                            | Page                                                                                                                       |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `/{locale}`                                    | Home: category chips and the 12 newest products.                                                                           |
| `/{locale}/products`                           | All products. The header search lands here with `?q=`.                                                                     |
| `/{locale}/c/{taxonomy}/{taxon path segments}` | A category: breadcrumbs, child chips, products of the subtree. The path is resolved from the taxonomies; unknown is `404`. |
| `/{locale}/p/{slug}`                           | A product: gallery, option buttons, price, breadcrumbs from the first taxon.                                               |
| `/sitemap.xml`, `/robots.txt`                  | Server routes, no locale prefix.                                                                                           |

- The `/$locale` layout route loads the i18n state and the taxonomies, reloaded on navigation after 5 minutes (`staleTime`); the root shell takes `<html lang>` from it.
- Option buttons on a product page choose the variant through `?variant=<uuid>` (`pickVariant`).
- Prices are formatted by the server functions (`priceMinText` on cards, `priceText` on variants), never in components: Node and the browser ship different CLDR data, and text formatted on both sides breaks hydration ([journal](journal.md)).
- Listing pages have typed search params: `q` (2–100), `options` (comma-separated option value uuids: lowercase, deduplicated, sorted, at most 20), `cursor` (uuid). `parseListingSearch` drops invalid values and never errors. The filter form and the Next / First page links only change the URL; the loader depends on the search. Page size is 24.

Code: [`catalog.functions.ts`](../../../apps/web/src/catalog/catalog.functions.ts) (server functions over the API), [`catalog-paths.ts`](../../../apps/web/src/catalog/catalog-paths.ts) (pure helpers: `parseListingSearch`, `normalizeOptions`, `categorySplat`, `findCategory`, `taxonTrail`, `childTaxons`, `pickVariant`).

## SEO

[`seo/seo.ts`](../../../apps/web/src/seo/seo.ts):

- `seoHead`: title, description (excerpt up to 160 characters), canonical URL without search params, `hreflang` alternates for every locale plus `x-default` (the network default locale), and `og:title`, `og:description`, `og:image`, `og:url`, `og:type`, `og:locale`.
- Pages with `q`, `options` or `cursor` get `noindex,follow`.
- `buildSitemap`: one `<url>` per page per locale with `xhtml:link` alternates and `lastmod` for products. Pages: home, `/products`, every taxon, every visible product.
- Canonical, `hreflang`, sitemap and `robots.txt` use [`SITE_URL`](../platform/configuration.md#variables).
- Pages under `/{locale}/` do not read the cookie or `Accept-Language`, so their HTML can be cached by URL; only `/` varies.

## Limits and not done yet

- The sitemap is not split above 50 000 URLs (the `volume` seed has about 650 products) and is built on every request, without caching.
- `q` is an `ilike '%…%'` scan over product names, without an index or a rate limit: fine for a few thousand products.
- `og:locale` is the bare locale (`uk`), not `language_TERRITORY`.
- Add to cart and the cart page: STF-03. Filter by availability: STF-02.
- Sorting other than newest first; a manual order of products in a taxon and its admin screen; a price range filter; facet counts.
- Responsive images, a resizer or CDN; `Cache-Control` and CDN setup.
- Per-locale slugs and redirects from old slugs.
- Hiding empty categories; taxon images and SEO texts.
