import { z } from 'zod';
import { moneyAmount } from '../openapi/money.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { assemblyStatus } from './inventory.schema.js';

export const assemblyStatusSchema = z.enum(assemblyStatus.enumValues).meta({
  id: 'AssemblyStatus',
  description:
    'draft: editable, no stock moved; posted: components consumed and bouquets produced, final; cancelled: dropped draft',
});

export const MAX_ASSEMBLY_LINES = 50;
export const MAX_ASSEMBLY_QTY = 1000;

const note = z.string().trim().min(1).max(2000);

const itemInputSchema = z
  .object({
    variantId: z.uuid().meta({ description: 'A stocked kit' }),
    qty: z
      .number()
      .int()
      .min(1)
      .max(MAX_ASSEMBLY_QTY)
      .meta({ description: 'Bouquets to assemble' }),
  })
  .meta({ id: 'AssemblyItemInput' });

const items = z
  .array(itemInputSchema)
  .min(1)
  .max(MAX_ASSEMBLY_LINES)
  .refine(
    (lines) => new Set(lines.map((l) => l.variantId)).size === lines.length,
    'Each kit can appear on one line only',
  );

export const createAssemblyRequestSchema = z
  .object({
    locationId: z.uuid(),
    note: note.optional(),
    items,
  })
  .meta({ id: 'CreateAssemblyRequest' });

export const updateAssemblyRequestSchema = z
  .object({
    locationId: z.uuid(),
    note: note.nullable(),
    items,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({
    id: 'UpdateAssemblyRequest',
    description: '`items` replaces the whole list of lines',
  });

export const assemblyIdSchema = z.uuid();

const shareSchema = z
  .object({
    batchId: z.uuid(),
    qty: z.number().int(),
    receivedAt: z.iso.datetime(),
    unitCost: moneyAmount.nullable(),
  })
  .meta({ id: 'AssemblyBatchShare' });

const componentSchema = z
  .object({
    variantId: z.uuid(),
    sku: z.string(),
    productName: z.string(),
    qtyPerKit: z.number().int(),
    qty: z.number().int(),
    movementId: z.uuid().nullable(),
    cost: moneyAmount.nullable(),
    batches: z.array(shareSchema),
  })
  .meta({
    id: 'AssemblyComponent',
    description:
      'Posted: what was consumed. Draft or cancelled: a preview of the current recipe, without movement, cost and batches',
  });

const itemSchema = z
  .object({
    id: z.uuid(),
    variantId: z.uuid(),
    sku: z.string(),
    productName: z.string(),
    qty: z.number().int(),
    movementId: z.uuid().nullable(),
    batchId: z
      .uuid()
      .nullable()
      .meta({ description: 'The batch of produced bouquets' }),
    unitCost: moneyAmount.nullable(),
    cost: moneyAmount.nullable(),
    components: z.array(componentSchema),
  })
  .meta({ id: 'AssemblyItem' });

const assemblyFields = {
  id: z.uuid(),
  number: z.string().meta({ example: 'AS-12' }),
  status: assemblyStatusSchema,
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

export const assemblySchema = z
  .object({ ...assemblyFields, items: z.array(itemSchema) })
  .meta({ id: 'Assembly' });

export const assemblySummarySchema = z
  .object({ ...assemblyFields, itemCount: z.number().int() })
  .meta({ id: 'AssemblySummary' });

export const assemblyPageSchema = pageSchema(
  assemblySummarySchema,
  'AssemblyPage',
);

export const listAssembliesQuerySchema = z.object({
  ...paginationQuery,
  status: assemblyStatusSchema.optional(),
  locationId: z.uuid().optional(),
});

export type AssemblyDto = z.infer<typeof assemblySchema>;
export type AssemblyPageDto = z.infer<typeof assemblyPageSchema>;
export type ListAssembliesQuery = z.infer<typeof listAssembliesQuerySchema>;
export type CreateAssemblyRequest = z.output<
  typeof createAssemblyRequestSchema
>;
export type UpdateAssemblyRequest = z.output<
  typeof updateAssemblyRequestSchema
>;
