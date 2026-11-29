import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure } from './failure';

type ApiVariant = ApiSchemas['Variant'];
type ApiProduct = ApiSchemas['Product'];

// The admin never edits metadata, so it is dropped here: it keeps private data
// out of the browser and the types serializable for server functions.
export type Variant = Omit<ApiVariant, 'publicMetadata' | 'privateMetadata'>;
export type Product = Omit<
  ApiProduct,
  'publicMetadata' | 'privateMetadata' | 'variants'
> & { variants: Variant[] };
export type ProductPage = { items: Product[]; nextCursor: string | null };

function toVariant(variant: ApiVariant): Variant {
  const {
    publicMetadata: _public,
    privateMetadata: _private,
    ...rest
  } = variant;
  return rest;
}

function toProduct(product: ApiProduct): Product {
  const {
    publicMetadata: _public,
    privateMetadata: _private,
    ...rest
  } = product;
  return { ...rest, variants: product.variants.map(toVariant) };
}

// Validators mirror apps/api/src/catalog/catalog.contract.ts. Metadata is never sent.
const idSchema = z.uuid();
const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const skuSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const nameSchema = z.string().trim().min(1).max(200);
const descriptionSchema = z.string().trim().max(10_000);
const statusSchema = z.enum(['draft', 'active']);
const positionSchema = z.number().int().min(0).max(10_000);
const optionValueIdsSchema = z.array(idSchema).max(20);
// Minor units of the network currency as a string; the API checks > 0 and the maximum.
const priceSchema = z.string().regex(/^[0-9]{1,11}$/);

export const listProducts = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      q: z.string().trim().min(1).max(100).optional(),
      status: statusSchema.optional(),
      taxonId: idSchema.optional(),
      kitType: z.enum(['none', 'stocked', 'made_to_order']).optional(),
      cursor: idSchema.optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  )
  .handler(async ({ context, data: query }): Promise<ProductPage> => {
    const { data, response } = await context.api.GET('/products', {
      params: { query },
    });
    if (data) {
      return { items: data.items.map(toProduct), nextCursor: data.nextCursor };
    }
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

/** One product, or null when the API answers 404. */
export const getProduct = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Product | null> => {
    const { data, response } = await context.api.GET('/products/{id}', {
      params: { path: { id } },
    });
    if (data) return toProduct(data);
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

export const createProduct = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      name: nameSchema,
      slug: slugSchema,
      description: descriptionSchema.optional(),
      status: statusSchema,
      sku: skuSchema,
      price: priceSchema.optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: body,
    }): Promise<{ ok: true; product: Product } | Failure> => {
      const { data, response } = await context.api.POST('/products', { body });
      if (!data) return failure(response, 'slugOrSkuTaken');
      return { ok: true, product: toProduct(data) };
    },
  );

export const updateProduct = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      name: nameSchema.optional(),
      slug: slugSchema.optional(),
      description: descriptionSchema.nullable().optional(),
      status: statusSchema.optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { id, ...body },
    }): Promise<{ ok: true; product: Product } | Failure> => {
      const { data, response } = await context.api.PATCH('/products/{id}', {
        params: { path: { id } },
        body,
      });
      if (!data) return failure(response, 'slugOrSkuTaken');
      return { ok: true, product: toProduct(data) };
    },
  );

export const deleteProduct = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(
    async ({ context, data: { id } }): Promise<{ ok: true } | Failure> => {
      const { response } = await context.api.DELETE('/products/{id}', {
        params: { path: { id } },
      });
      if (!response.ok) return failure(response, 'usedInRecipe');
      return { ok: true };
    },
  );

export const createVariant = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      productId: idSchema,
      sku: skuSchema,
      position: positionSchema,
      optionValueIds: optionValueIdsSchema.optional(),
      price: priceSchema.optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { productId, ...body },
    }): Promise<{ ok: true; variant: Variant } | Failure> => {
      const { data, response } = await context.api.POST(
        '/products/{id}/variants',
        { params: { path: { id: productId } }, body },
      );
      if (!data) return failure(response, 'variantTaken');
      return { ok: true, variant: toVariant(data) };
    },
  );

export const updateVariant = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      productId: idSchema,
      variantId: idSchema,
      sku: skuSchema.optional(),
      position: positionSchema.optional(),
      optionValueIds: optionValueIdsSchema.optional(),
      // null removes the price
      price: priceSchema.nullable().optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { productId, variantId, ...body },
    }): Promise<{ ok: true; variant: Variant } | Failure> => {
      const { data, response } = await context.api.PATCH(
        '/products/{id}/variants/{variantId}',
        { params: { path: { id: productId, variantId } }, body },
      );
      if (!data) return failure(response, 'variantTaken');
      return { ok: true, variant: toVariant(data) };
    },
  );

export const deleteVariant = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ productId: idSchema, variantId: idSchema }))
  .handler(
    async ({
      context,
      data: { productId, variantId },
    }): Promise<{ ok: true } | Failure> => {
      const { response } = await context.api.DELETE(
        '/products/{id}/variants/{variantId}',
        { params: { path: { id: productId, variantId } } },
      );
      if (!response.ok) return failure(response, 'usedInRecipe');
      return { ok: true };
    },
  );

/** Replaces the kit type and the recipe of a variant. */
export const setVariantComposition = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      productId: idSchema,
      variantId: idSchema,
      kitType: z.enum(['none', 'stocked', 'made_to_order']),
      components: z
        .array(
          z.object({
            variantId: idSchema,
            qty: z.number().int().min(1).max(1000),
          }),
        )
        .max(50),
    }),
  )
  .handler(
    async ({
      context,
      data: { productId, variantId, ...body },
    }): Promise<{ ok: true; variant: Variant } | Failure> => {
      const { data, response } = await context.api.PUT(
        '/products/{id}/variants/{variantId}/composition',
        { params: { path: { id: productId, variantId } }, body },
      );
      // The only 409 of this endpoint: the variant is a component of a live kit.
      if (!data) return failure(response, 'componentCannotBeKit');
      return { ok: true, variant: toVariant(data) };
    },
  );

/** Replaces the product's taxons (all taxonomies at once). */
export const setProductTaxons = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema, taxonIds: z.array(idSchema).max(100) }))
  .handler(
    async ({
      context,
      data: { id, taxonIds },
    }): Promise<{ ok: true; product: Product } | Failure> => {
      const { data, response } = await context.api.PUT(
        '/products/{id}/taxons',
        { params: { path: { id } }, body: { taxonIds } },
      );
      if (!data) return failure(response);
      return { ok: true, product: toProduct(data) };
    },
  );

/** Replaces the product's option types; the order of the ids is their position. */
export const setProductOptionTypes = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({ id: idSchema, optionTypeIds: z.array(idSchema).max(20) }),
  )
  .handler(
    async ({
      context,
      data: { id, optionTypeIds },
    }): Promise<{ ok: true; product: Product } | Failure> => {
      const { data, response } = await context.api.PUT(
        '/products/{id}/option-types',
        { params: { path: { id } }, body: { optionTypeIds } },
      );
      if (!data) return failure(response, 'optionTypesConflict');
      return { ok: true, product: toProduct(data) };
    },
  );
