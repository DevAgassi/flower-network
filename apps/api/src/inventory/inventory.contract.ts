import { z } from 'zod';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { stockMovementType, stockSourceType } from './inventory.schema.js';

export const stockMovementTypeSchema = z
  .enum(stockMovementType.enumValues)
  .meta({
    id: 'StockMovementType',
    description:
      'Why stock changed; the sign of `qty` follows the type (`count_adjustment` either way)',
  });

export const stockSourceTypeSchema = z.enum(stockSourceType.enumValues).meta({
  id: 'StockSourceType',
  description: 'The kind of document a movement comes from',
});

export const stockItemSchema = z
  .object({
    variantId: z.uuid(),
    sku: z.string(),
    productId: z.uuid(),
    productName: z.string(),
    physicalQty: z
      .number()
      .int()
      .meta({ description: 'Pieces at the location' }),
    reservedQty: z
      .number()
      .int()
      .meta({ description: 'Pieces promised to unfinished orders' }),
    availableQty: z.number().int().meta({
      description: 'Physical minus reserved, never below 0',
    }),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'StockItem' });

export const stockMovementSchema = z
  .object({
    id: z.uuid(),
    variantId: z.uuid(),
    sku: z.string(),
    productName: z.string(),
    type: stockMovementTypeSchema,
    qty: z.number().int().meta({ description: 'Signed pieces, never 0' }),
    qtyAfter: z
      .number()
      .int()
      .meta({ description: 'Physical quantity right after this movement' }),
    sourceType: stockSourceTypeSchema,
    sourceId: z.uuid(),
    reason: z.string().nullable(),
    userId: z.uuid().nullable().meta({ description: 'Null for system jobs' }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'StockMovement' });

export const stockPageSchema = pageSchema(stockItemSchema, 'StockPage');
export const stockMovementPageSchema = pageSchema(
  stockMovementSchema,
  'StockMovementPage',
);

export const locationIdParamSchema = z.uuid();

export const listStockQuerySchema = z.object({ ...paginationQuery });
export const listMovementsQuerySchema = z.object({
  ...paginationQuery,
  variantId: z.uuid().optional().meta({ description: 'Only this variant' }),
});

export type StockItemDto = z.infer<typeof stockItemSchema>;
export type StockMovementDto = z.infer<typeof stockMovementSchema>;
export type StockPageDto = z.infer<typeof stockPageSchema>;
export type StockMovementPageDto = z.infer<typeof stockMovementPageSchema>;
export type ListStockQuery = z.infer<typeof listStockQuerySchema>;
export type ListMovementsQuery = z.infer<typeof listMovementsQuerySchema>;
