import { z } from 'zod';
import { moneyAmount } from '../openapi/money.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { stockCountStatus } from './inventory.schema.js';

export const stockCountStatusSchema = z.enum(stockCountStatus.enumValues).meta({
  id: 'StockCountStatus',
  description:
    'draft: editable, no stock moved; posted: differences applied, final; cancelled: dropped draft',
});

export const MAX_COUNT_LINES = 1000;
export const MAX_COUNTED_QTY = 1_000_000;

const note = z.string().trim().min(1).max(2000);

const itemInputSchema = z
  .object({
    variantId: z.uuid(),
    countedQty: z.number().int().min(0).max(MAX_COUNTED_QTY),
    reason: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .meta({ description: 'Why the stock differs, if known' }),
  })
  .meta({ id: 'StockCountItemInput' });

const items = z
  .array(itemInputSchema)
  .min(1)
  .max(MAX_COUNT_LINES)
  .refine(
    (lines) => new Set(lines.map((l) => l.variantId)).size === lines.length,
    'A variant can appear on one line only',
  );

export const createStockCountRequestSchema = z
  .object({
    locationId: z.uuid(),
    note: note.optional(),
    items,
  })
  .meta({ id: 'NewStockCount' });

export const updateStockCountRequestSchema = z
  .object({
    locationId: z.uuid(),
    note: note.nullable(),
    items,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({
    id: 'StockCountChanges',
    description:
      '`items` replaces the whole list of lines and re-reads the expected quantities; a new `locationId` does the same for the stored lines',
  });

export const stockCountIdSchema = z.uuid();

const shareSchema = z
  .object({
    batchId: z.uuid(),
    qty: z.number().int(),
    receivedAt: z.iso.datetime(),
    unitCost: moneyAmount.nullable(),
  })
  .meta({ id: 'StockCountBatchShare' });

const itemSchema = z
  .object({
    id: z.uuid(),
    variantId: z.uuid(),
    sku: z.string(),
    productName: z.string(),
    expectedQty: z.number().int(),
    countedQty: z.number().int(),
    differenceQty: z.number().int().meta({
      description: '`countedQty - expectedQty`: negative is a shortage',
    }),
    reason: z.string().nullable(),
    movementId: z.uuid().nullable(),
    cost: moneyAmount.nullable(),
    batches: z.array(shareSchema),
  })
  .meta({ id: 'StockCountItem' });

const stockCountFields = {
  id: z.uuid(),
  number: z.string().meta({ example: 'SC-42' }),
  status: stockCountStatusSchema,
  locationId: z.uuid(),
  note: z.string().nullable(),
  countedAt: z.iso.datetime(),
  shortageCost: moneyAmount.nullable(),
  surplusCost: moneyAmount.nullable(),
  createdBy: z.uuid(),
  postedBy: z.uuid().nullable(),
  postedAt: z.iso.datetime().nullable(),
  cancelledAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

export const stockCountSchema = z
  .object({ ...stockCountFields, items: z.array(itemSchema) })
  .meta({ id: 'StockCount' });

export const stockCountSummarySchema = z
  .object({ ...stockCountFields, itemCount: z.number().int() })
  .meta({ id: 'StockCountSummary' });

export const stockCountPageSchema = pageSchema(
  stockCountSummarySchema,
  'StockCountPage',
);

export const listStockCountsQuerySchema = z.object({
  ...paginationQuery,
  status: stockCountStatusSchema.optional(),
  locationId: z.uuid().optional(),
});

export type StockCountDto = z.infer<typeof stockCountSchema>;
export type StockCountPageDto = z.infer<typeof stockCountPageSchema>;
export type ListStockCountsQuery = z.infer<typeof listStockCountsQuerySchema>;
export type CreateStockCountRequest = z.output<
  typeof createStockCountRequestSchema
>;
export type UpdateStockCountRequest = z.output<
  typeof updateStockCountRequestSchema
>;
