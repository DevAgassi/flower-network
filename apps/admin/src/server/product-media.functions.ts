import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { authMiddleware } from './auth-middleware';
import { type Failure, mediaFailure } from './failure';

export type ProductMedia = ApiSchemas['ProductMedia'];

// Validators mirror apps/api/src/catalog/catalog.contract.ts.
const idSchema = z.uuid();
const altSchema = z.string().max(300);

/**
 * One photo per call: the browser sends the files one after another. The
 * input is a `FormData` (productId, file, alt?, variantId?); a server
 * function accepts it as is, and the file is forwarded to the API as
 * multipart. The size and type checks are the API's; the browser pre-checks
 * them only to save the transfer.
 */
const uploadInput = z.object({
  productId: idSchema,
  file: z.instanceof(File),
  alt: altSchema.optional(),
  variantId: idSchema.optional(),
});

/** An empty or missing text field means "not given". */
function text(data: FormData, name: string): string | undefined {
  const value = data.get(name);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

export const uploadProductPhoto = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator((data: FormData) => {
    if (!(data instanceof FormData)) throw new Error('Expected FormData');
    return uploadInput.parse({
      productId: text(data, 'productId'),
      file: data.get('file'),
      alt: text(data, 'alt'),
      variantId: text(data, 'variantId'),
    });
  })
  .handler(
    async ({
      context,
      data: { productId, file, alt, variantId },
    }): Promise<{ ok: true; media: ProductMedia } | Failure> => {
      const { data, error, response } = await context.api.POST(
        '/products/{id}/media',
        {
          params: { path: { id: productId } },
          // The generated type has the file as a string; the serializer builds
          // the real multipart body (openapi-fetch drops the JSON content type
          // for a FormData, so fetch sets the boundary).
          body: { file: '' },
          bodySerializer: () => {
            const form = new FormData();
            form.set('file', file, file.name);
            if (alt) form.set('alt', alt);
            if (variantId) form.set('variantId', variantId);
            return form;
          },
        },
      );
      if (!data) return mediaFailure(response, error);
      return { ok: true, media: data };
    },
  );

export const updateProductPhoto = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      productId: idSchema,
      mediaId: idSchema,
      // An empty alt clears it; null binds the photo to the whole product.
      alt: altSchema.nullable().optional(),
      variantId: idSchema.nullable().optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { productId, mediaId, ...body },
    }): Promise<{ ok: true; media: ProductMedia } | Failure> => {
      const { data, error, response } = await context.api.PATCH(
        '/products/{id}/media/{mediaId}',
        { params: { path: { id: productId, mediaId } }, body },
      );
      if (!data) return mediaFailure(response, error);
      return { ok: true, media: data };
    },
  );

export const reorderProductPhotos = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({ productId: idSchema, mediaIds: z.array(idSchema).max(20) }),
  )
  .handler(
    async ({
      context,
      data: { productId, mediaIds },
    }): Promise<{ ok: true; media: ProductMedia[] } | Failure> => {
      const { data, error, response } = await context.api.PUT(
        '/products/{id}/media/order',
        { params: { path: { id: productId } }, body: { mediaIds } },
      );
      if (!data) return mediaFailure(response, error);
      return { ok: true, media: data };
    },
  );

export const deleteProductPhoto = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ productId: idSchema, mediaId: idSchema }))
  .handler(
    async ({
      context,
      data: { productId, mediaId },
    }): Promise<{ ok: true } | Failure> => {
      const { error, response } = await context.api.DELETE(
        '/products/{id}/media/{mediaId}',
        { params: { path: { id: productId, mediaId } } },
      );
      if (!response.ok) return mediaFailure(response, error);
      return { ok: true };
    },
  );
