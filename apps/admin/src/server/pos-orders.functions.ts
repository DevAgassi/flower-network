import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure } from './failure';

export type PosQueueOrder = ApiSchemas['PosQueueOrder'];
export type PosQueuePage = ApiSchemas['PosQueuePage'];
export type StaffOrder = ApiSchemas['StaffOrder'];

// Validators mirror apps/api/src/pos/pos.contract.ts and orders.contract.ts.
const idSchema = z.uuid();
const orderNumberSchema = z.string().regex(/^R[0-9]{9}$/);

/** The online orders of a store to work on, oldest first. */
export const listPosQueue = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      locationId: idSchema,
      state: z.enum(['confirmed', 'assembling', 'in_delivery']).optional(),
      cursor: idSchema.optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { locationId, ...query },
    }): Promise<PosQueuePage> => {
      const { data, response } = await context.api.GET(
        '/pos/locations/{locationId}/orders',
        { params: { path: { locationId }, query } },
      );
      if (data) return data;
      onUnauthorized(response);
      throw new Error(`API responded ${response.status}`);
    },
  );

export type QueueOrderResult = { ok: true; order: StaffOrder } | Failure;

/** The order card: lines, recipient, card message, address. */
export const getQueueOrder = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ number: orderNumberSchema }))
  .handler(async ({ context, data }): Promise<QueueOrderResult> => {
    const { data: order, response } = await context.api.GET(
      '/orders/{number}',
      { params: { path: { number: data.number } } },
    );
    if (order) return { ok: true, order };
    return failure(response);
  });
