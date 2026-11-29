import { z } from 'zod';
import { moneyAmount, moneyInput } from '../openapi/money.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { goodsReceiptStatus } from './procurement.schema.js';

export const goodsReceiptStatusSchema = z
  .enum(goodsReceiptStatus.enumValues)
  .meta({
    id: 'GoodsReceiptStatus',
    description:
      'draft: editable, no stock yet; posted: stock and batches written, final; cancelled: dropped draft',
  });

export const MAX_RECEIPT_LINES = 500;
export const MAX_LINE_QTY = 1_000_000;

const supplierDocument = z.string().trim().min(1).max(100);
const note = z.string().trim().min(1).max(2000);
const receivedAt = z.iso.datetime().meta({
  description: 'When the goods arrived; not in the future',
});

const itemInputSchema = z
  .object({
    variantId: z.uuid(),
    qty: z.number().int().min(1).max(MAX_LINE_QTY),
    unitCost: moneyInput,
  })
  .meta({ id: 'GoodsReceiptItemInput' });

const items = z
  .array(itemInputSchema)
  .min(1)
  .max(MAX_RECEIPT_LINES)
  .refine(
    (lines) => new Set(lines.map((l) => l.variantId)).size === lines.length,
    'A variant can appear on one line only',
  );

export const createGoodsReceiptRequestSchema = z
  .object({
    supplierId: z.uuid(),
    locationId: z.uuid(),
    supplierDocument: supplierDocument.optional(),
    receivedAt: receivedAt.optional(),
    note: note.optional(),
    items,
  })
  .meta({ id: 'CreateGoodsReceiptRequest' });

export const updateGoodsReceiptRequestSchema = z
  .object({
    supplierId: z.uuid(),
    locationId: z.uuid(),
    supplierDocument: supplierDocument.nullable(),
    receivedAt: receivedAt.nullable(),
    note: note.nullable(),
    items,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({
    id: 'UpdateGoodsReceiptRequest',
    description: '`items` replaces the whole list of lines',
  });

export const goodsReceiptIdSchema = z.uuid();

const itemSchema = z
  .object({
    id: z.uuid(),
    variantId: z.uuid(),
    sku: z.string(),
    productName: z.string(),
    qty: z.number().int(),
    unitCost: moneyAmount,
    lineTotal: moneyAmount,
    movementId: z.uuid().nullable(),
  })
  .meta({ id: 'GoodsReceiptItem' });

const supplierRefSchema = z
  .object({ id: z.uuid(), name: z.string() })
  .meta({ id: 'GoodsReceiptSupplier' });

const receiptFields = {
  id: z.uuid(),
  number: z.string().meta({ example: 'GR-42' }),
  status: goodsReceiptStatusSchema,
  locationId: z.uuid(),
  supplier: supplierRefSchema,
  supplierDocument: z.string().nullable(),
  receivedAt: z.iso.datetime().nullable(),
  note: z.string().nullable(),
  totalCost: moneyAmount,
  createdBy: z.uuid(),
  postedBy: z.uuid().nullable(),
  postedAt: z.iso.datetime().nullable(),
  cancelledAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

export const goodsReceiptSchema = z
  .object({ ...receiptFields, items: z.array(itemSchema) })
  .meta({ id: 'GoodsReceipt' });

export const goodsReceiptSummarySchema = z
  .object({ ...receiptFields, itemCount: z.number().int() })
  .meta({ id: 'GoodsReceiptSummary' });

export const goodsReceiptPageSchema = pageSchema(
  goodsReceiptSummarySchema,
  'GoodsReceiptPage',
);

export const listGoodsReceiptsQuerySchema = z.object({
  ...paginationQuery,
  status: goodsReceiptStatusSchema.optional(),
  locationId: z.uuid().optional(),
  supplierId: z.uuid().optional(),
});

export type GoodsReceiptDto = z.infer<typeof goodsReceiptSchema>;
export type GoodsReceiptSummaryDto = z.infer<typeof goodsReceiptSummarySchema>;
export type GoodsReceiptPageDto = z.infer<typeof goodsReceiptPageSchema>;
export type ListGoodsReceiptsQuery = z.infer<
  typeof listGoodsReceiptsQuerySchema
>;
export type CreateGoodsReceiptRequest = z.output<
  typeof createGoodsReceiptRequestSchema
>;
export type UpdateGoodsReceiptRequest = z.output<
  typeof updateGoodsReceiptRequestSchema
>;
