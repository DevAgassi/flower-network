import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure, stockFailure } from './failure';

export type WriteOff = ApiSchemas['WriteOff'];
export type WriteOffItem = ApiSchemas['WriteOffItem'];
export type WriteOffSummary = ApiSchemas['WriteOffSummary'];
export type WriteOffStatus = ApiSchemas['WriteOffStatus'];
export type WriteOffReason = ApiSchemas['WriteOffReason'];
export type WriteOffPage = {
  items: WriteOffSummary[];
  nextCursor: string | null;
};

// Validators mirror apps/api/src/inventory/write-offs.contract.ts.
const idSchema = z.uuid();
const statusSchema = z.enum(['draft', 'posted', 'cancelled']);
const reasonSchema = z.enum([
  'wilted',
  'damaged',
  'supplier_defect',
  'lost',
  'internal_use',
  'other',
]);
const itemsSchema = z
  .array(
    z.object({
      variantId: idSchema,
      qty: z.number().int().min(1).max(1_000_000),
      reason: reasonSchema,
      batchId: idSchema.optional(),
    }),
  )
  .min(1)
  .max(500)
  .refine(
    (lines) =>
      new Set(lines.map((l) => `${l.variantId}/${l.batchId ?? ''}/${l.reason}`))
        .size === lines.length,
  );
const noteSchema = z.string().trim().min(1).max(2000);

type Saved = { ok: true; writeOff: WriteOff } | Failure;

export const listWriteOffs = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      status: statusSchema.optional(),
      locationId: idSchema.optional(),
      cursor: idSchema.optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  )
  .handler(async ({ context, data: query }): Promise<WriteOffPage> => {
    const { data, response } = await context.api.GET('/write-offs', {
      params: { query },
    });
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

/** One write-off with its lines, or null when the API answers 404. */
export const getWriteOff = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<WriteOff | null> => {
    const { data, response } = await context.api.GET('/write-offs/{id}', {
      params: { path: { id } },
    });
    if (data) return data;
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

export const createWriteOff = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      locationId: idSchema,
      note: noteSchema.optional(),
      items: itemsSchema,
    }),
  )
  .handler(async ({ context, data: body }): Promise<Saved> => {
    const { data, response } = await context.api.POST('/write-offs', { body });
    if (!data) return failure(response);
    return { ok: true, writeOff: data };
  });

/** Updates a draft: `items` replaces all lines, `null` clears the note. */
export const updateWriteOff = createServerFn({ method: 'POST' })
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
    const { data, response } = await context.api.PATCH('/write-offs/{id}', {
      params: { path: { id } },
      body,
    });
    if (!data) return failure(response, 'documentNotDraft');
    return { ok: true, writeOff: data };
  });

/** Posting: a 409 is a cancelled document, short stock or a short chosen batch. */
export const postWriteOff = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Saved> => {
    const { data, error, response } = await context.api.POST(
      '/write-offs/{id}/post',
      { params: { path: { id } } },
    );
    if (!data) return stockFailure(response, error, 'documentNotDraft');
    return { ok: true, writeOff: data };
  });

export const cancelWriteOff = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Saved> => {
    const { data, response } = await context.api.POST(
      '/write-offs/{id}/cancel',
      { params: { path: { id } } },
    );
    if (!data) return failure(response, 'documentNotDraft');
    return { ok: true, writeOff: data };
  });
