import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure, stockFailure } from './failure';

export type StockTransfer = ApiSchemas['StockTransfer'];
export type StockTransferSummary = ApiSchemas['StockTransferSummary'];
export type StockTransferStatus = ApiSchemas['StockTransferStatus'];
export type StockTransferPage = {
  items: StockTransferSummary[];
  nextCursor: string | null;
};

// Validators mirror apps/api/src/inventory/stock-transfers.contract.ts.
const idSchema = z.uuid();
const statusSchema = z.enum([
  'draft',
  'shipped',
  'received',
  'closed',
  'cancelled',
]);
const uniqueVariants = (lines: readonly { variantId: string }[]) =>
  new Set(lines.map((line) => line.variantId)).size === lines.length;
const itemsSchema = z
  .array(
    z.object({
      variantId: idSchema,
      qty: z.number().int().min(1).max(1_000_000),
    }),
  )
  .min(1)
  .max(500)
  .refine(uniqueVariants);
const receiveItemsSchema = z
  .array(
    z.object({
      variantId: idSchema,
      qtyReceived: z.number().int().min(0).max(1_000_000),
    }),
  )
  .min(1)
  .max(500)
  .refine(uniqueVariants);
const noteSchema = z.string().trim().min(1).max(2000);

type Saved = { ok: true; transfer: StockTransfer } | Failure;

export const listStockTransfers = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      status: statusSchema.optional(),
      locationId: idSchema.optional(),
      cursor: idSchema.optional(),
    }),
  )
  .handler(async ({ context, data: query }): Promise<StockTransferPage> => {
    const { data, response } = await context.api.GET('/stock-transfers', {
      params: { query },
    });
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

/** One transfer with its lines, or null when the API answers 404. */
export const getStockTransfer = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<StockTransfer | null> => {
    const { data, response } = await context.api.GET('/stock-transfers/{id}', {
      params: { path: { id } },
    });
    if (data) return data;
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

export const createStockTransfer = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      fromLocationId: idSchema,
      toLocationId: idSchema,
      note: noteSchema.optional(),
      items: itemsSchema,
    }),
  )
  .handler(async ({ context, data: body }): Promise<Saved> => {
    const { data, response } = await context.api.POST('/stock-transfers', {
      body,
    });
    if (!data) return failure(response);
    return { ok: true, transfer: data };
  });

/** Updates a draft: `items` replaces all lines, `null` clears the note. */
export const updateStockTransfer = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      fromLocationId: idSchema.optional(),
      toLocationId: idSchema.optional(),
      note: noteSchema.nullable().optional(),
      items: itemsSchema.optional(),
    }),
  )
  .handler(async ({ context, data: { id, ...body } }): Promise<Saved> => {
    const { data, response } = await context.api.PATCH(
      '/stock-transfers/{id}',
      { params: { path: { id } }, body },
    );
    if (!data) return failure(response, 'documentNotDraft');
    return { ok: true, transfer: data };
  });

export const shipStockTransfer = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Saved> => {
    const { data, error, response } = await context.api.POST(
      '/stock-transfers/{id}/ship',
      { params: { path: { id } } },
    );
    if (!data) return stockFailure(response, error, 'documentNotDraft');
    return { ok: true, transfer: data };
  });

/** Receives a shipped transfer: every line once with the pieces counted. */
export const receiveStockTransfer = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema, items: receiveItemsSchema }))
  .handler(async ({ context, data: { id, items } }): Promise<Saved> => {
    const { data, response } = await context.api.POST(
      '/stock-transfers/{id}/receive',
      { params: { path: { id } }, body: { items } },
    );
    if (!data) return failure(response, 'documentStatusChanged');
    return { ok: true, transfer: data };
  });

export const closeStockTransfer = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema, note: noteSchema.optional() }))
  .handler(async ({ context, data: { id, note } }): Promise<Saved> => {
    const { data, response } = await context.api.POST(
      '/stock-transfers/{id}/close',
      { params: { path: { id } }, body: { note } },
    );
    if (!data) return failure(response, 'documentStatusChanged');
    return { ok: true, transfer: data };
  });

export const cancelStockTransfer = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Saved> => {
    const { data, response } = await context.api.POST(
      '/stock-transfers/{id}/cancel',
      { params: { path: { id } } },
    );
    if (!data) return failure(response, 'documentNotDraft');
    return { ok: true, transfer: data };
  });
