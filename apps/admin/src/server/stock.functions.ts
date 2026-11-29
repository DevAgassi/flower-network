import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure } from './failure';

export type StockItem = ApiSchemas['StockItem'];
export type StockBatch = ApiSchemas['StockBatch'];
export type StockMovement = ApiSchemas['StockMovement'];
export type StockPage<T> = { items: T[]; nextCursor: string | null };

/** A page, or a typed failure (403: no access to the location). */
export type StockAnswer<T> = { ok: true; page: StockPage<T> } | Failure;

// Validators mirror apps/api/src/inventory/inventory.contract.ts.
const idSchema = z.uuid();
const pageQuery = {
  locationId: idSchema,
  cursor: idSchema.optional(),
};
const variantQuery = { ...pageQuery, variantId: idSchema.optional() };

/** Balances of one location. */
export const listStock = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object(pageQuery))
  .handler(
    async ({
      context,
      data: { locationId, cursor },
    }): Promise<StockAnswer<StockItem>> => {
      const { data, response } = await context.api.GET(
        '/locations/{locationId}/stock',
        { params: { path: { locationId }, query: { cursor } } },
      );
      if (!data) return failure(response);
      return { ok: true, page: data };
    },
  );

/** Open batches, oldest first; `unitCost` is null without `inventory:costs`. */
export const listBatches = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object(variantQuery))
  .handler(
    async ({
      context,
      data: { locationId, ...query },
    }): Promise<StockAnswer<StockBatch>> => {
      const { data, response } = await context.api.GET(
        '/locations/{locationId}/stock/batches',
        { params: { path: { locationId }, query } },
      );
      if (!data) return failure(response);
      return { ok: true, page: data };
    },
  );

/** Movement history, newest first. */
export const listMovements = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object(variantQuery))
  .handler(
    async ({
      context,
      data: { locationId, ...query },
    }): Promise<StockAnswer<StockMovement>> => {
      const { data, response } = await context.api.GET(
        '/locations/{locationId}/stock/movements',
        { params: { path: { locationId }, query } },
      );
      if (!data) return failure(response);
      return { ok: true, page: data };
    },
  );
