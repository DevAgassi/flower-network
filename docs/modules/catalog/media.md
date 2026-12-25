---
title: Product photos
module: catalog
kind: reference
audience: [developer]
---

# Product photos

Photos of products, stored in S3-compatible object storage (RustFS locally, ADR-11). Issue: [#38](https://github.com/DevAgassi/flower-network/issues/38). Staff steps: [Manage product photos](guides/photos.md).

Code: [`media.service.ts`](../../../apps/api/src/catalog/media.service.ts), [`media-image.ts`](../../../apps/api/src/storage/media-image.ts), [`product-media.controller.ts`](../../../apps/api/src/catalog/product-media.controller.ts), [`storage/`](../../../apps/api/src/storage/) · Tests: [`product-media.e2e-spec.ts`](../../../apps/api/test/product-media.e2e-spec.ts) (real PostgreSQL and RustFS), [`media-image.spec.ts`](../../../apps/api/src/storage/media-image.spec.ts)

## Storage model

- **Upload goes through the API**, not straight from the browser to S3. The API sees the real bytes, so it can validate and re-encode them; the bucket needs no CORS and no "confirm upload" step.
- **One stored image per photo:** WebP, at most 2048 px on the longest edge.
- **Key:** `media/products/<productId>/<mediaId>.webp`. The media id is a UUIDv7 and a key is never reused, so objects are served with `Cache-Control: public, max-age=31536000, immutable`.
- **Reading is public.** The bucket policy lets anyone read `media/*` without credentials (set by `s3-init`, see [Local infrastructure](../platform/local-infrastructure.md#object-storage)). The API returns `url = S3_PUBLIC_URL + key`. Everything else in the bucket stays private.
- **`ObjectStorage`** ([`object-storage.ts`](../../../apps/api/src/storage/object-storage.ts)) is the only code that talks to S3: `put`, `delete`, `deleteMany`, `publicUrl`. `StorageModule` is global, like Redis. Checksums are sent only when required (`WHEN_REQUIRED`), because the SDK defaults break several S3-compatible servers. Variables: [Configuration](../platform/configuration.md#variables).

### Table `product_media`

| Column                         | Notes                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------ |
| `id`                           | UUIDv7; also the file name in the key                                          |
| `product_id`                   | foreign key to `products`                                                      |
| `variant_id`                   | null = the whole product; otherwise a variant of the same product              |
| `storage_key`                  | unique; must start with `media/`                                               |
| `content_type`                 | always `image/webp` today                                                      |
| `width`, `height`, `byte_size` | of the stored image, so pages can reserve space; all greater than 0            |
| `alt`                          | up to 300 characters, null when empty                                          |
| `position`                     | display order from 0; gaps are allowed, ties fall back to the id; not negative |
| `created_at`, `updated_at`     |                                                                                |

- **Composite foreign key** `(variant_id, product_id)` to `product_variants (id, product_id)` (backed by a unique index on those two columns): the database refuses a photo bound to another product's variant. It is not checked while `variant_id` is null.
- **Primary photo** is the first by `(position, id)`. There is no flag; the list thumbnail in the admin is `media[0]`.
- **Hard delete.** Nothing in history (orders, stock) points at a photo, so the soft-delete rule does not apply.
- Deleting a variant moves its photos to the product level (`variant_id = null`) in the same transaction.

## Limits

| Limit               | Value                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| Accepted formats    | JPEG, PNG, WebP, detected from the bytes; the file name and MIME type are ignored                |
| File size           | 15 MB                                                                                            |
| Pixels of the input | JPEG 100 megapixels; PNG and WebP 40 megapixels (they decode at full size, JPEG shrinks on load) |
| Parallel decoding   | 2 images at a time in one process (`concurrency`); others wait                                   |
| Photos per product  | 20                                                                                               |
| Stored image        | fit into 2048 × 2048, never enlarged, WebP quality 82                                            |

HEIC is not accepted: the prebuilt `sharp` cannot decode it. iOS Safari converts a picked photo to JPEG when the file input accepts only JPEG, PNG and WebP, which the admin does.

## Processing

[`processImage`](../../../apps/api/src/storage/media-image.ts) runs before anything is stored:

1. An empty or oversized file is refused; the format and the pixel count are read from the header only, so a decompression bomb is caught before decoding.
2. `sharp` applies the EXIF orientation (`autoOrient`), fits the image into 2048 × 2048 and encodes WebP. Only the first frame of an animated PNG or WebP is kept.
3. Metadata (EXIF with GPS, XMP, ICC) is not copied, so the stored file is upright and carries no location.

Refusals are `400` with a machine-readable `code` the admin translates:

| `code`                | When                                                                  |
| --------------------- | --------------------------------------------------------------------- |
| `unsupported_image`   | not JPEG, PNG or WebP, empty, or broken pixel data                    |
| `image_too_large`     | over 15 MB (a multer `413` is mapped to this) or over the pixel limit |
| `media_limit_reached` | the product already has 20 photos                                     |

## Write order

The photo of a category ([Taxonomies](taxonomies.md#photo)) and of a [content page](../content/README.md) uses the same processing and the same order; the shared part is [`image-upload.ts`](../../../apps/api/src/storage/image-upload.ts).

1. Cheap checks first (live product, variant of this product, fewer than 20 photos), then the CPU work.
2. **The object is written first, then the row**, in a transaction that locks the product row (`FOR UPDATE`, the lock variant writes take too). The limit and the "variant of this product" rule are checked again under that lock, so two parallel uploads cannot exceed 20.
3. If the transaction fails with an `HttpException` (limit, variant, product gone), the object is deleted again (best effort; a failure is logged). Any other error may come after a COMMIT whose reply was lost, so the object is kept: a row must never point at nothing.
4. An object can still be orphaned if the process dies between the two steps. A bucket sweep is not done.

New photos go to the end of the list (`max(position) + 1`).

## Deleting a photo

`DELETE` removes the row and adds an outbox message in one transaction; the object is removed afterwards. A rolled-back transaction never deletes the object, and a failing S3 is retried by the outbox.

- Topic `catalog.media.deleted`, key = product id, payload `{ mediaId, productId, storageKey }`.
- Handler `ProductMediaService.deleteObject`, consumer **`catalog-media-object-cleanup`** (permanent name). Deleting a missing key succeeds, so a redelivered message is harmless and the handler needs no inbox record. This is the first business handler of the [outbox](../platform/outbox.md#example-first-business-handler).

## API

| Endpoint                              | Permission       | Body                                                       | Response                                                                                |
| ------------------------------------- | ---------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `POST /products/:id/media`            | `catalog:manage` | `multipart/form-data`: `file`, optional `alt`, `variantId` | `201 ProductMedia`; `400` (codes above, no file, foreign variant), `403`, `404` product |
| `PATCH /products/:id/media/:mediaId`  | `catalog:manage` | `{ alt?, variantId? }`, at least one; `null` clears        | `200 ProductMedia`; `400`, `403`, `404`                                                 |
| `PUT /products/:id/media/order`       | `catalog:manage` | `{ mediaIds }`: every photo of the product exactly once    | `200 ProductMedia[]`; `400` (missing, unknown or repeated id), `403`, `404`             |
| `DELETE /products/:id/media/:mediaId` | `catalog:manage` | —                                                          | `204`; `400`, `403`, `404`                                                              |

- `ProductMedia = { id, url, width, height, alt, variantId, position }`.
- `PATCH /products/:id/media/:mediaId` also takes `translations` (`alt` per locale); `ProductMedia` always returns it. A photo's translations are deleted with it. Rules: [Content translations](../platform/localization.md#content-translations).
- Photos are read with the product: `GET /products` and `GET /products/:id` return `media: ProductMedia[]` in display order ([Products](products.md#api)). Any staff member can read them.
- The multipart text fields are validated by `StandardSchemaValidationPipe` by hand in the controller; see [API contract](../platform/api-contract.md#multipart-uploads).
- Every write locks the live product row; a deleted product answers `404`.

## Seed

`pnpm db:seed` gives every product of the `tiny` and `demo` profiles one placeholder photo (an 800 × 800 solid-colour JPEG derived from the slug, alt = product name), uploaded through `ProductMediaService.upload` like any photo. `volume` gets none. `--reset` deletes the objects of the rows it removes. Details: [Seed data](../platform/seed-data.md#what-is-generated).

## Not yet

Responsive sizes and an image resizer or CDN, video and documents, location images, presigned direct uploads, a sweep of orphaned objects, image editing.
