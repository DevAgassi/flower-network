---
title: Taxonomies and taxons
module: catalog
kind: reference
audience: [developer]
---

# Taxonomies and taxons

Category trees of the catalog. Issue: [#35](https://github.com/DevAgassi/flower-network/issues/35).

## Data

- **`taxonomies`** — independent trees: "Category", "Occasion", more without code changes. `name`, `slug` (unique among not deleted), `position`, timestamps, `deleted_at`.
- **`taxons`** — nodes: `taxonomy_id`, `parent_id` (null at the top), `name`, `slug`, `path` (`ltree`), `position` (order among siblings), `description` (a line of text for the storefront, up to 300 characters, null when empty), timestamps, `deleted_at`.
- **`taxon_photos`** — at most one photo per taxon (`taxon_id` is the primary key): `storage_key`, `content_type`, `width`, `height`, `byte_size`, `created_at`. A table of its own keeps every column `not null`. See [Photo](#photo).
- **`product_taxons`** — links: `product_id`, `taxon_id`, `position` (manual order of products inside the taxon; new links go last). A product can be in any number of taxons in any taxonomies.

## Paths on `ltree`

Every taxon stores the slugs from the top: `flowers.roses.ecuador`. The extension is enabled in migration `0000`; Drizzle maps the column through a small `customType`.

```sql
-- everything under Flowers, one indexed query, no recursion
select * from taxons where taxonomy_id = $1 and path <@ 'flowers';
```

- A GiST index (`taxons_path_gist`) serves `<@`.
- Paths are unique **per taxonomy** among not deleted taxons (`taxons_path_unique`), which also makes slugs unique among siblings. Two taxonomies may both have `roses`.
- Slugs are lowercase `a-z 0-9` with single hyphens — valid `ltree` labels since PostgreSQL 16.

### Move and rename

Changing a taxon's `slug` or `parentId` rewrites the paths of its whole subtree in one transaction:

```sql
update taxons set path = case
  when nlevel(path) = nlevel(:old) then :new          -- the taxon itself
  else :new || subpath(path, nlevel(:old))            -- its descendants
end
where taxonomy_id = :t and deleted_at is null and path <@ :old;
```

The `CASE` is needed: `subpath`/`subltree` with an empty remainder fails with `invalid positions` ([journal](journal.md)). Moving a taxon into itself or its own subtree answers `400`; a slug already used by a sibling answers `409`.

### Delete

`DELETE /taxons/:id` soft-deletes the taxon and its subtree; `DELETE /taxonomies/:id` soft-deletes the taxonomy and all its taxons. Product links to deleted taxons are removed — links are not history. The photos of the whole subtree are deleted too. The freed slugs can be used again.

## Photo

The storefront shows top-level categories and occasions as tiles with a photo ([sections](../storefront/design.md#sections)). Code: [`taxon-photo.service.ts`](../../../apps/api/src/catalog/taxon-photo.service.ts), the only place that touches `taxon_photos`.

- The checks, the re-encoding and the order "object first, row second" are those of [product photos](media.md#processing) (`processImage`, `storeThenSave` in [`image-upload.ts`](../../../apps/api/src/catalog/image-upload.ts)); the longest edge is 1200 px.
- Key: `media/taxons/<taxonId>/<uuid>.webp`, new for every upload, so a replaced photo is never served from a cache.
- No alt text: the photo always stands next to the name of the taxon, so pages give it `alt=""`.
- Every write locks the live taxon row, and so does a delete of the taxon. Two uploads at once: the later one removes the object of the earlier. An upload to a taxon deleted meanwhile answers `404` and deletes its own object.
- An object is removed only through the outbox: topic `catalog.taxon-photo.deleted`, key = taxon id, payload `{ taxonId, storageKey }`, consumer **`catalog-taxon-photo-object-cleanup`** (permanent name).

## API

| Endpoint                      | Permission       | Response                                                                            |
| ----------------------------- | ---------------- | ----------------------------------------------------------------------------------- |
| `GET /taxonomies`             | session          | `200 Taxonomy[]`                                                                    |
| `POST /taxonomies`            | `catalog:manage` | `201`; `400` slug is the name of a storefront page, `409` slug taken                |
| `PATCH /taxonomies/:id`       | `catalog:manage` | `200`; `404`, `409`                                                                 |
| `DELETE /taxonomies/:id`      | `catalog:manage` | `204`                                                                               |
| `GET /taxonomies/:id/taxons`  | session          | `200 Taxon[]`, the whole tree depth-first                                           |
| `POST /taxonomies/:id/taxons` | `catalog:manage` | `201`; `400` unknown parent, `409` sibling slug                                     |
| `PATCH /taxons/:id`           | `catalog:manage` | `200`; `400` move into own subtree, `409`                                           |
| `DELETE /taxons/:id`          | `catalog:manage` | `204`                                                                               |
| `PUT /taxons/:id/photo`       | `catalog:manage` | `200 Taxon`, multipart `file`; `400` `unsupported_image` / `image_too_large`, `404` |
| `DELETE /taxons/:id/photo`    | `catalog:manage` | `204`; `404` when there is no photo                                                 |
| `PUT /products/:id/taxons`    | `catalog:manage` | `200 Product`; `400` unknown taxon                                                  |
| `GET /products?taxonId=…`     | session          | products in the taxon **or any descendant**                                         |

`Taxon` = `{ id, taxonomyId, parentId, name, slug, path, depth, position, description, photo }`, where `photo` is `{ url, width, height }` or null. The tree comes as a flat list in depth-first order (each parent before its children, siblings by `position`, then name); the UI nests it by `parentId`. A flat list keeps the contract free of recursive schemas.

`PATCH /taxonomies/:id` and `PATCH /taxons/:id` take `translations` (`name` per locale, for a taxon also `description`); `Taxonomy` and `Taxon` return it. Each field falls back to the base text on its own. Rules: [Content translations](../platform/localization.md#content-translations). Slugs are not translated.

The slug of a taxonomy is the first part of the category address on the storefront: `/uk/categories/flowers` ([Storefront](../storefront/README.md#pages)). So it cannot be the name of a page there: `cart`, `products`, `stores` and so on are `400`.

## Not yet

Reordering products inside a taxon, SEO texts, a form for translations in the admin.
