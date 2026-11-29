import { z } from 'zod';
import { moneyAmount } from '../openapi/money.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { writeOffReason, writeOffStatus } from './inventory.schema.js';

export const writeOffStatusSchema = z.enum(writeOffStatus.enumValues).meta({
  id: 'WriteOffStatus',
  description:
    'draft: editable, no stock moved; posted: stock written off, final; cancelled: dropped draft',
});

export const writeOffReasonSchema = z.enum(writeOffReason.enumValues).meta({
  id: 'WriteOffReason',
  description:
    'wilted: natural spoilage; damaged: broken or crushed; supplier_defect: arrived unfit; lost: missing pieces; internal_use: display, samples, gifts, staff; other: anything else, needs the document note',
});

export const MAX_WRITE_OFF_LINES = 500;
export const MAX_LINE_QTY = 1_000_000;

const note = z.string().trim().min(1).max(2000);

const itemInputSchema = z
  .object({
    variantId: z.uuid(),
    qty: z.number().int().min(1).max(MAX_LINE_QTY),
    reason: writeOffReasonSchema,
    batchId: z
      .uuid()
      .optional()
      .meta({ description: 'Take the pieces from this batch; omit for FIFO' }),
  })
  .meta({ id: 'WriteOffItemInput' });

const items = z
  .array(itemInputSchema)
  .min(1)
  .max(MAX_WRITE_OFF_LINES)
  .refine(
    (lines) =>
      new Set(lines.map((l) => `${l.variantId}/${l.batchId ?? ''}/${l.reason}`))
        .size === lines.length,
    'The same variant, batch and reason can appear on one line only',
  );

export const createWriteOffRequestSchema = z
  .object({
    locationId: z.uuid(),
    note: note.optional(),
    items,
  })
  .meta({ id: 'CreateWriteOffRequest' });

export const updateWriteOffRequestSchema = z
  .object({
    locationId: z.uuid(),
    note: note.nullable(),
    items,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({
    id: 'UpdateWriteOffRequest',
    description: '`items` replaces the whole list of lines',
  });

export const writeOffIdSchema = z.uuid();

const shareSchema = z
  .object({
    batchId: z.uuid(),
    qty: z.number().int(),
    receivedAt: z.iso.datetime(),
    unitCost: moneyAmount.nullable(),
  })
  .meta({ id: 'WriteOffBatchShare' });

const itemSchema = z
  .object({
    id: z.uuid(),
    variantId: z.uuid(),
    sku: z.string(),
    productName: z.string(),
    qty: z.number().int(),
    reason: writeOffReasonSchema,
    batchId: z.uuid().nullable(),
    movementId: z.uuid().nullable(),
    cost: moneyAmount.nullable(),
    batches: z.array(shareSchema),
  })
  .meta({ id: 'WriteOffItem' });

const writeOffFields = {
  id: z.uuid(),
  number: z.string().meta({ example: 'WO-42' }),
  status: writeOffStatusSchema,
  locationId: z.uuid(),
  note: z.string().nullable(),
  totalCost: moneyAmount.nullable(),
  createdBy: z.uuid(),
  postedBy: z.uuid().nullable(),
  postedAt: z.iso.datetime().nullable(),
  cancelledAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

export const writeOffSchema = z
  .object({ ...writeOffFields, items: z.array(itemSchema) })
  .meta({ id: 'WriteOff' });

export const writeOffSummarySchema = z
  .object({ ...writeOffFields, itemCount: z.number().int() })
  .meta({ id: 'WriteOffSummary' });

export const writeOffPageSchema = pageSchema(
  writeOffSummarySchema,
  'WriteOffPage',
);

export const listWriteOffsQuerySchema = z.object({
  ...paginationQuery,
  status: writeOffStatusSchema.optional(),
  locationId: z.uuid().optional(),
});

export type WriteOffDto = z.infer<typeof writeOffSchema>;
export type WriteOffPageDto = z.infer<typeof writeOffPageSchema>;
export type ListWriteOffsQuery = z.infer<typeof listWriteOffsQuerySchema>;
export type CreateWriteOffRequest = z.output<
  typeof createWriteOffRequestSchema
>;
export type UpdateWriteOffRequest = z.output<
  typeof updateWriteOffRequestSchema
>;
