---
title: Catalog journal
module: catalog
kind: journal
audience: [developer]
---

# Catalog journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

### Migration created the composite foreign key before the index it needs

- **When:** 2026-11-29 · CAT-05 (#38)
- **Symptom:** applying the generated migration of `product_media` failed.
- **Cause:** `drizzle-kit generate` emitted the composite foreign key `(variant_id, product_id)` before the unique index on `product_variants (id, product_id)` that it references. It does not order statements by dependency.
- **Fix:** the statements in [`0019_catalog_media.sql`](../../../apps/api/drizzle/0019_catalog_media.sql) were reordered by hand (index first, then the key), before the migration was applied anywhere else.
- **Lesson:** read a generated migration before applying it, especially when a foreign key targets a new index. An unapplied migration may be edited; one on `main` never.

### Test image had no EXIF orientation

- **When:** 2026-11-29 · CAT-05 (#38)
- **Symptom:** a fixture JPEG meant to carry EXIF orientation 6 did not have the tag.
- **Cause:** `sharp` `withExif()` cannot set the `Orientation` tag.
- **Fix:** fixtures in [`media-image.spec.ts`](../../../apps/api/src/catalog/media-image.spec.ts) and the e2e test set it with `withMetadata({ orientation: 6 })` (GPS and camera fields go through `withExif`) and assert `orientation` is 6 before the upload.
- **Lesson:** assert the precondition of a fixture (the input really has orientation 6), not only the result.

### Moving a taxon failed with "invalid positions"

- **When:** 2026-11-21 · CAT-02 (#35)
- **Symptom:** `PATCH /taxons/:id` with a new slug or parent answered `500`; PostgreSQL: `invalid positions`.
- **Cause:** the subtree update built each path as `new || subltree(path, nlevel(old), nlevel(path))`. For the moved taxon itself the remainder is empty (`start = end`), and `subltree`/`subpath` reject an empty range instead of returning an empty path.
- **Fix:** a `CASE` in [`taxonomy.service.ts`](../../../apps/api/src/catalog/taxonomy.service.ts): the taxon itself gets the new path, descendants get `new || subpath(path, nlevel(old))`.
- **Lesson:** `ltree` functions do not accept empty ranges; test path rewrites on the node itself, not only on its descendants.
