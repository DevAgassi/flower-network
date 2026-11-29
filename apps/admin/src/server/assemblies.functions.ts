import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure, stockFailure } from './failure';

export type Assembly = ApiSchemas['Assembly'];
export type AssemblyItem = ApiSchemas['AssemblyItem'];
export type AssemblySummary = ApiSchemas['AssemblySummary'];
export type AssemblyStatus = ApiSchemas['AssemblyStatus'];
export type AssemblyPage = {
  items: AssemblySummary[];
  nextCursor: string | null;
};

// Validators mirror apps/api/src/inventory/assemblies.contract.ts.
const idSchema = z.uuid();
const statusSchema = z.enum(['draft', 'posted', 'cancelled']);
const itemsSchema = z
  .array(
    z.object({
      variantId: idSchema,
      qty: z.number().int().min(1).max(1000),
    }),
  )
  .min(1)
  .max(50)
  .refine(
    (lines) =>
      new Set(lines.map((line) => line.variantId)).size === lines.length,
  );
const noteSchema = z.string().trim().min(1).max(2000);

type Saved = { ok: true; assembly: Assembly } | Failure;

export const listAssemblies = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      status: statusSchema.optional(),
      locationId: idSchema.optional(),
      cursor: idSchema.optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  )
  .handler(async ({ context, data: query }): Promise<AssemblyPage> => {
    const { data, response } = await context.api.GET('/assemblies', {
      params: { query },
    });
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

/** One assembly with its lines, or null when the API answers 404. */
export const getAssembly = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Assembly | null> => {
    const { data, response } = await context.api.GET('/assemblies/{id}', {
      params: { path: { id } },
    });
    if (data) return data;
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

export const createAssembly = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      locationId: idSchema,
      note: noteSchema.optional(),
      items: itemsSchema,
    }),
  )
  .handler(async ({ context, data: body }): Promise<Saved> => {
    const { data, response } = await context.api.POST('/assemblies', { body });
    if (!data) return failure(response);
    return { ok: true, assembly: data };
  });

/** Updates a draft: `items` replaces all lines, `null` clears the note. */
export const updateAssembly = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      locationId: idSchema.optional(),
      note: noteSchema.nullable().optional(),
      items: itemsSchema.optional(),
    }),
  )
  .handler(async ({ context, data: { id, ...body } }): Promise<Saved> => {
    const { data, response } = await context.api.PATCH('/assemblies/{id}', {
      params: { path: { id } },
      body,
    });
    if (!data) return failure(response, 'documentNotDraft');
    return { ok: true, assembly: data };
  });

/** Posting: a 409 is a cancelled document or short component stock. */
export const postAssembly = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Saved> => {
    const { data, error, response } = await context.api.POST(
      '/assemblies/{id}/post',
      { params: { path: { id } } },
    );
    if (!data) return stockFailure(response, error, 'documentNotDraft');
    return { ok: true, assembly: data };
  });

export const cancelAssembly = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Saved> => {
    const { data, response } = await context.api.POST(
      '/assemblies/{id}/cancel',
      { params: { path: { id } } },
    );
    if (!data) return failure(response, 'documentNotDraft');
    return { ok: true, assembly: data };
  });
