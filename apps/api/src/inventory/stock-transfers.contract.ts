import { z } from 'zod';
import { moneyAmount } from '../openapi/money.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { stockTransferStatus } from './inventory.schema.js';

export const stockTransferStatusSchema = z
  .enum(stockTransferStatus.enumValues)
  .meta({
    id: 'StockTransferStatus',
    description:
      'draft: editable, no stock moved; shipped: in transit, in no location stock; received: arrived with a shortfall, waits for review; closed: final; cancelled: dropped draft',
  });

export const MAX_TRANSFER_LINES = 500;
export const MAX_LINE_QTY = 1_000_000;

const note = z.string().trim().min(1).max(2000);

const uniqueVariants = (lines: readonly { variantId: string }[]) =>
  new Set(lines.map((l) => l.variantId)).size === lines.length;

const itemInputSchema = z
  .object({
    variantId: z.uuid(),
    qty: z.number().int().min(1).max(MAX_LINE_QTY),
  })
  .meta({ id: 'StockTransferItemInput' });

const items = z
  .array(itemInputSchema)
  .min(1)
  .max(MAX_TRANSFER_LINES)
  .refine(uniqueVariants, 'A variant can appear on one line only');

export const createStockTransferRequestSchema = z
  .object({
    fromLocationId: z.uuid(),
    toLocationId: z.uuid(),
    note: note.optional(),
    items,
  })
  .meta({ id: 'CreateStockTransferRequest' });

export const updateStockTransferRequestSchema = z
  .object({
    fromLocationId: z.uuid(),
    toLocationId: z.uuid(),
    note: note.nullable(),
    items,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({
    id: 'UpdateStockTransferRequest',
    description: '`items` replaces the whole list of lines',
  });

export const receiveStockTransferRequestSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            variantId: z.uuid(),
            qtyReceived: z.number().int().min(0).max(MAX_LINE_QTY),
          })
          .meta({ id: 'StockTransferReceiveItem' }),
      )
      .min(1)
      .max(MAX_TRANSFER_LINES)
      .refine(uniqueVariants, 'A variant can appear on one line only'),
  })
  .meta({
    id: 'ReceiveStockTransferRequest',
    description: 'Every line of the transfer, once, with the pieces counted',
  });

export const closeStockTransferRequestSchema = z
  .object({ note: note.optional() })
  .meta({ id: 'CloseStockTransferRequest' });

export const stockTransferIdSchema = z.uuid();

const shareSchema = z
  .object({
    batchId: z.uuid(),
    qty: z.number().int(),
    receivedAt: z.iso.datetime(),
    unitCost: moneyAmount.nullable(),
  })
  .meta({ id: 'StockTransferBatchShare' });

const itemSchema = z
  .object({
    id: z.uuid(),
    variantId: z.uuid(),
    sku: z.string(),
    productName: z.string(),
    qtySent: z.number().int(),
    qtyReceived: z.number().int().nullable(),
    qtyLost: z.number().int().nullable(),
    lossCost: moneyAmount.nullable(),
    outMovementId: z.uuid().nullable(),
    batches: z.array(shareSchema),
  })
  .meta({ id: 'StockTransferItem' });

const transferFields = {
  id: z.uuid(),
  number: z.string().meta({ example: 'TR-42' }),
  status: stockTransferStatusSchema,
  fromLocationId: z.uuid(),
  toLocationId: z.uuid(),
  note: z.string().nullable(),
  lossCost: moneyAmount.nullable(),
  createdBy: z.uuid(),
  shippedBy: z.uuid().nullable(),
  shippedAt: z.iso.datetime().nullable(),
  receivedBy: z.uuid().nullable(),
  receivedAt: z.iso.datetime().nullable(),
  closedBy: z.uuid().nullable(),
  closedAt: z.iso.datetime().nullable(),
  closeNote: z.string().nullable(),
  cancelledAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

export const stockTransferSchema = z
  .object({ ...transferFields, items: z.array(itemSchema) })
  .meta({ id: 'StockTransfer' });

export const stockTransferSummarySchema = z
  .object({ ...transferFields, itemCount: z.number().int() })
  .meta({ id: 'StockTransferSummary' });

export const stockTransferPageSchema = pageSchema(
  stockTransferSummarySchema,
  'StockTransferPage',
);

export const listStockTransfersQuerySchema = z.object({
  ...paginationQuery,
  status: stockTransferStatusSchema.optional(),
  locationId: z.uuid().optional(),
});

export type StockTransferDto = z.infer<typeof stockTransferSchema>;
export type StockTransferPageDto = z.infer<typeof stockTransferPageSchema>;
export type ListStockTransfersQuery = z.infer<
  typeof listStockTransfersQuerySchema
>;
export type CreateStockTransferRequest = z.output<
  typeof createStockTransferRequestSchema
>;
export type UpdateStockTransferRequest = z.output<
  typeof updateStockTransferRequestSchema
>;
export type ReceiveStockTransferRequest = z.output<
  typeof receiveStockTransferRequestSchema
>;
export type CloseStockTransferRequest = z.output<
  typeof closeStockTransferRequestSchema
>;
