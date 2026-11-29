import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure, stockFailure } from './failure';

export type StockCount = ApiSchemas['StockCount'];
export type StockCountSummary = ApiSchemas['StockCountSummary'];
export type StockCountStatus = ApiSchemas['StockCountStatus'];
export type StockCountPage = {
  items: StockCountSummary[];
  nextCursor: string | null;
};

// Validators mirror apps/api/src/inventory/stock-counts.contract.ts.
const idSchema = z.uuid();
const statusSchema = z.enum(['draft', 'posted', 'cancelled']);
const itemsSchema = z
  .array(
    z.object({
      variantId: idSchema,
      countedQty: z.number().int().min(0).max(1_000_000),
      reason: z.string().trim().min(1).max(500).optional(),
    }),
  )
  .min(1)
  .max(1000)
  .refine(
    (lines) =>
      new Set(lines.map((line) => line.variantId)).size === lines.length,
  );
const noteSchema = z.string().trim().min(1).max(2000);

type Saved = { ok: true; count: StockCount } | Failure;

export const listStockCounts = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      status: statusSchema.optional(),
      locationId: idSchema.optional(),
      cursor: idSchema.optional(),
    }),
  )
  .handler(async ({ context, data: query }): Promise<StockCountPage> => {
    const { data, response } = await context.api.GET('/stock-counts', {
      params: { query },
    });
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

/** One count with its lines, or null when the API answers 404. */
export const getStockCount = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<StockCount | null> => {
    const { data, response } = await context.api.GET('/stock-counts/{id}', {
      params: { path: { id } },
    });
    if (data) return data;
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

export const createStockCount = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      locationId: idSchema,
      note: noteSchema.optional(),
      items: itemsSchema,
    }),
  )
  .handler(async ({ context, data: body }): Promise<Saved> => {
    const { data, response } = await context.api.POST('/stock-counts', {
      body,
    });
    if (!data) return failure(response);
    return { ok: true, count: data };
  });

/** Updates a draft: `items` replaces all lines (expected quantities are re-read), `null` clears the note. */
export const updateStockCount = createServerFn({ method: 'POST' })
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
    const { data, response } = await context.api.PATCH('/stock-counts/{id}', {
      params: { path: { id } },
      body,
    });
    if (!data) return failure(response, 'documentNotDraft');
    return { ok: true, count: data };
  });

export const postStockCount = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Saved> => {
    const { data, error, response } = await context.api.POST(
      '/stock-counts/{id}/post',
      { params: { path: { id } } },
    );
    if (!data) return stockFailure(response, error, 'documentNotDraft');
    return { ok: true, count: data };
  });

export const cancelStockCount = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Saved> => {
    const { data, response } = await context.api.POST(
      '/stock-counts/{id}/cancel',
      { params: { path: { id } } },
    );
    if (!data) return failure(response, 'documentNotDraft');
    return { ok: true, count: data };
  });
