import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure, mediaFailure } from './failure';

export type Taxonomy = ApiSchemas['Taxonomy'];
export type Taxon = ApiSchemas['Taxon'];
export type CategoryTree = { taxonomy: Taxonomy; taxons: Taxon[] };

// Validators mirror apps/api/src/catalog/catalog.contract.ts.
const idSchema = z.uuid();
const nameSchema = z.string().trim().min(1).max(100);
const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const positionSchema = z.number().int().min(0).max(10_000);
/** An empty text clears it. */
const descriptionSchema = z.string().trim().max(300);

export const listTaxonomies = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<Taxonomy[]> => {
    const { data, response } = await context.api.GET('/taxonomies');
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

export const createTaxonomy = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({ name: nameSchema, slug: slugSchema, position: positionSchema }),
  )
  .handler(
    async ({
      context,
      data: body,
    }): Promise<{ ok: true; taxonomy: Taxonomy } | Failure> => {
      const { data, response } = await context.api.POST('/taxonomies', {
        body,
      });
      if (!data) return failure(response, 'slugTaken');
      return { ok: true, taxonomy: data };
    },
  );

export const updateTaxonomy = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      name: nameSchema.optional(),
      slug: slugSchema.optional(),
      position: positionSchema.optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { id, ...body },
    }): Promise<{ ok: true; taxonomy: Taxonomy } | Failure> => {
      const { data, response } = await context.api.PATCH('/taxonomies/{id}', {
        params: { path: { id } },
        body,
      });
      if (!data) return failure(response, 'slugTaken');
      return { ok: true, taxonomy: data };
    },
  );

export const deleteTaxonomy = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(
    async ({ context, data: { id } }): Promise<{ ok: true } | Failure> => {
      const { response } = await context.api.DELETE('/taxonomies/{id}', {
        params: { path: { id } },
      });
      if (!response.ok) return failure(response);
      return { ok: true };
    },
  );

/** The taxons of one taxonomy in tree order (depth first), or null when the taxonomy does not exist. */
export const listTaxons = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ taxonomyId: idSchema }))
  .handler(
    async ({ context, data: { taxonomyId } }): Promise<Taxon[] | null> => {
      const { data, response } = await context.api.GET(
        '/taxonomies/{id}/taxons',
        { params: { path: { id: taxonomyId } } },
      );
      if (data) return data;
      onUnauthorized(response);
      if (response.status === 404) return null;
      throw new Error(`API responded ${response.status}`);
    },
  );

/** Every taxonomy with its taxons, for pickers and trees. */
export const listCategoryTrees = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<CategoryTree[]> => {
    const { data: taxonomies, response } = await context.api.GET('/taxonomies');
    if (!taxonomies) {
      onUnauthorized(response);
      throw new Error(`API responded ${response.status}`);
    }
    return Promise.all(
      taxonomies.map(async (taxonomy): Promise<CategoryTree> => {
        const { data, response: taxonsResponse } = await context.api.GET(
          '/taxonomies/{id}/taxons',
          { params: { path: { id: taxonomy.id } } },
        );
        if (!data) {
          onUnauthorized(taxonsResponse);
          throw new Error(`API responded ${taxonsResponse.status}`);
        }
        return { taxonomy, taxons: data };
      }),
    );
  });

export const createTaxon = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      taxonomyId: idSchema,
      name: nameSchema,
      slug: slugSchema,
      parentId: idSchema.optional(),
      position: positionSchema,
      description: descriptionSchema,
    }),
  )
  .handler(
    async ({
      context,
      data: { taxonomyId, ...body },
    }): Promise<{ ok: true; taxon: Taxon } | Failure> => {
      const { data, response } = await context.api.POST(
        '/taxonomies/{id}/taxons',
        { params: { path: { id: taxonomyId } }, body },
      );
      if (!data) return failure(response, 'slugTaken');
      return { ok: true, taxon: data };
    },
  );

export const updateTaxon = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      name: nameSchema.optional(),
      slug: slugSchema.optional(),
      /** `null` moves the taxon to the top level. */
      parentId: idSchema.nullable().optional(),
      position: positionSchema.optional(),
      description: descriptionSchema.optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { id, ...body },
    }): Promise<{ ok: true; taxon: Taxon } | Failure> => {
      const { data, response } = await context.api.PATCH('/taxons/{id}', {
        params: { path: { id } },
        body,
      });
      if (!data) return failure(response, 'slugTaken');
      return { ok: true, taxon: data };
    },
  );

/**
 * Sets or replaces the photo of a taxon. The input is a `FormData` (id,
 * file), forwarded to the API as multipart like a product photo.
 */
export const setTaxonPhoto = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator((data: FormData) => {
    if (!(data instanceof FormData)) throw new Error('Expected FormData');
    return z
      .object({ id: idSchema, file: z.instanceof(File) })
      .parse({ id: data.get('id'), file: data.get('file') });
  })
  .handler(
    async ({
      context,
      data: { id, file },
    }): Promise<{ ok: true } | Failure> => {
      const { error, response } = await context.api.PUT('/taxons/{id}/photo', {
        params: { path: { id } },
        // The generated type has the file as a string; the serializer builds
        // the real multipart body.
        body: { file: '' },
        bodySerializer: () => {
          const form = new FormData();
          form.set('file', file, file.name);
          return form;
        },
      });
      if (!response.ok) return mediaFailure(response, error);
      return { ok: true };
    },
  );

export const deleteTaxonPhoto = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(
    async ({ context, data: { id } }): Promise<{ ok: true } | Failure> => {
      const { response } = await context.api.DELETE('/taxons/{id}/photo', {
        params: { path: { id } },
      });
      // 404: someone deleted it already, which is what was asked for.
      if (!response.ok && response.status !== 404) return failure(response);
      return { ok: true };
    },
  );

export const deleteTaxon = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(
    async ({ context, data: { id } }): Promise<{ ok: true } | Failure> => {
      const { response } = await context.api.DELETE('/taxons/{id}', {
        params: { path: { id } },
      });
      if (!response.ok) return failure(response);
      return { ok: true };
    },
  );
