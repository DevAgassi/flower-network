import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure } from './failure';

export type GoodsReceipt = ApiSchemas['GoodsReceipt'];
export type GoodsReceiptSummary = ApiSchemas['GoodsReceiptSummary'];
export type GoodsReceiptPage = {
  items: GoodsReceiptSummary[];
  nextCursor: string | null;
};

// Validators mirror apps/api/src/procurement/goods-receipts.contract.ts.
// Money crosses the server-function boundary as a string of minor units.
const idSchema = z.uuid();
const statusSchema = z.enum(['draft', 'posted', 'cancelled']);
const itemSchema = z.object({
  variantId: idSchema,
  qty: z.number().int().min(1).max(1_000_000),
  unitCost: z
    .string()
    .regex(/^\d{1,11}$/)
    .refine((value) => BigInt(value) <= 10_000_000_000n),
});
const itemsSchema = z
  .array(itemSchema)
  .min(1)
  .max(500)
  .refine(
    (lines) =>
      new Set(lines.map((line) => line.variantId)).size === lines.length,
  );
const supplierDocumentSchema = z.string().trim().min(1).max(100);
const receivedAtSchema = z.iso.datetime();
const noteSchema = z.string().trim().min(1).max(2000);

type Saved = { ok: true; receipt: GoodsReceipt } | Failure;

export const listGoodsReceipts = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      status: statusSchema.optional(),
      locationId: idSchema.optional(),
      supplierId: idSchema.optional(),
      cursor: idSchema.optional(),
    }),
  )
  .handler(async ({ context, data: query }): Promise<GoodsReceiptPage> => {
    const { data, response } = await context.api.GET('/goods-receipts', {
      params: { query },
    });
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

/** One receipt with its lines, or null when the API answers 404. */
export const getGoodsReceipt = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<GoodsReceipt | null> => {
    const { data, response } = await context.api.GET('/goods-receipts/{id}', {
      params: { path: { id } },
    });
    if (data) return data;
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

export const createGoodsReceipt = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      supplierId: idSchema,
      locationId: idSchema,
      supplierDocument: supplierDocumentSchema.optional(),
      receivedAt: receivedAtSchema.optional(),
      note: noteSchema.optional(),
      items: itemsSchema,
    }),
  )
  .handler(async ({ context, data: body }): Promise<Saved> => {
    const { data, response } = await context.api.POST('/goods-receipts', {
      body,
    });
    if (!data) return failure(response);
    return { ok: true, receipt: data };
  });

/** Updates a draft: `items` replaces all lines, `null` clears an optional field. */
export const updateGoodsReceipt = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      supplierId: idSchema.optional(),
      locationId: idSchema.optional(),
      supplierDocument: supplierDocumentSchema.nullable().optional(),
      receivedAt: receivedAtSchema.nullable().optional(),
      note: noteSchema.nullable().optional(),
      items: itemsSchema.optional(),
    }),
  )
  .handler(async ({ context, data: { id, ...body } }): Promise<Saved> => {
    const { data, response } = await context.api.PATCH('/goods-receipts/{id}', {
      params: { path: { id } },
      body,
    });
    if (!data) return failure(response, 'documentNotDraft');
    return { ok: true, receipt: data };
  });

export const postGoodsReceipt = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Saved> => {
    const { data, response } = await context.api.POST(
      '/goods-receipts/{id}/post',
      { params: { path: { id } } },
    );
    if (!data) return failure(response, 'documentNotDraft');
    return { ok: true, receipt: data };
  });

export const cancelGoodsReceipt = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Saved> => {
    const { data, response } = await context.api.POST(
      '/goods-receipts/{id}/cancel',
      { params: { path: { id } } },
    );
    if (!data) return failure(response, 'documentNotDraft');
    return { ok: true, receipt: data };
  });
