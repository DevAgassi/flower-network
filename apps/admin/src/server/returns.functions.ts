import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure, returnFailure, waiveFailure } from './failure';

export type ReturnAuthorization = ApiSchemas['ReturnAuthorization'];
export type ReturnAuthorizationSummary =
  ApiSchemas['ReturnAuthorizationSummary'];
export type ReturnItem = ApiSchemas['ReturnItem'];
export type ReturnAuthorizationState = ApiSchemas['ReturnAuthorizationState'];
export type ReturnReason = ApiSchemas['ReturnReason'];
export type ReturnDecision = ApiSchemas['ReturnDecision'];
export type ReturnPage = {
  items: ReturnAuthorizationSummary[];
  nextCursor: string | null;
};
export type ReturnOrder = ApiSchemas['StaffOrder'];

// Validators mirror apps/api/src/orders/returns.contract.ts.
const idSchema = z.uuid();
const orderNumberSchema = z.string().regex(/^R[0-9]{9}$/);
const stateSchema = z.enum(['authorized', 'received', 'cancelled']);
const reasonSchema = z.enum([
  'quality',
  'damaged',
  'wrong_item',
  'delivery_failed',
  'changed_mind',
  'other',
]);
const decisionSchema = z.enum(['restock', 'write_off', 'not_returned']);
const noteSchema = z.string().trim().min(1).max(2000);
const itemsSchema = z
  .array(
    z.object({
      orderItemId: idSchema,
      qty: z.number().int().min(1).max(1_000_000),
      decision: decisionSchema,
    }),
  )
  .min(1)
  .max(200);

type Saved = { ok: true; return: ReturnAuthorization } | Failure;

export const listReturns = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      state: stateSchema.optional(),
      locationId: idSchema.optional(),
      orderNumber: orderNumberSchema.optional(),
      cursor: idSchema.optional(),
      limit: z.number().int().min(1).max(200).optional(),
      /** `true`: the queue of received returns awaiting a refund. */
      refundDue: z.boolean().optional(),
    }),
  )
  .handler(
    async ({ context, data: { refundDue, ...rest } }): Promise<ReturnPage> => {
      const query = refundDue ? { ...rest, refundDue: 'true' as const } : rest;
      const { data, response } = await context.api.GET('/returns', {
        params: { query },
      });
      if (data) return data;
      onUnauthorized(response);
      throw new Error(`API responded ${response.status}`);
    },
  );

/** One return with its items, or null when the API answers 404. */
export const getReturn = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(
    async ({ context, data: { id } }): Promise<ReturnAuthorization | null> => {
      const { data, response } = await context.api.GET('/returns/{id}', {
        params: { path: { id } },
      });
      if (data) return data;
      onUnauthorized(response);
      if (response.status === 404) return null;
      throw new Error(`API responded ${response.status}`);
    },
  );

/** The order a return is made from (its lines), or null when there is no such order. */
export const getOrderForReturn = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ number: orderNumberSchema }))
  .handler(
    async ({ context, data: { number } }): Promise<ReturnOrder | null> => {
      const { data, response } = await context.api.GET('/orders/{number}', {
        params: { path: { number } },
      });
      if (data) return data;
      onUnauthorized(response);
      if (response.status === 404) return null;
      throw new Error(`API responded ${response.status}`);
    },
  );

/** Creating: a 409 is an order that cannot take returns or more pieces than are open. */
export const createReturn = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      orderNumber: orderNumberSchema,
      reason: reasonSchema,
      note: noteSchema.optional(),
      items: itemsSchema,
    }),
  )
  .handler(async ({ context, data: body }): Promise<Saved> => {
    const { data, error, response } = await context.api.POST('/returns', {
      body,
    });
    if (!data) return returnFailure(response, error, 'documentStatusChanged');
    return { ok: true, return: data };
  });

/** Updates an authorized return: `items` replaces all items, `null` clears the note. */
export const updateReturn = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      reason: reasonSchema.optional(),
      note: noteSchema.nullable().optional(),
      items: itemsSchema.optional(),
    }),
  )
  .handler(async ({ context, data: { id, ...body } }): Promise<Saved> => {
    const { data, error, response } = await context.api.PATCH('/returns/{id}', {
      params: { path: { id } },
      body,
    });
    if (!data) return returnFailure(response, error, 'documentStatusChanged');
    return { ok: true, return: data };
  });

/** Receiving: a 409 is a cancelled return or an order that cannot take returns. */
export const receiveReturn = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Saved> => {
    const { data, error, response } = await context.api.POST(
      '/returns/{id}/receive',
      { params: { path: { id } } },
    );
    if (!data) return returnFailure(response, error, 'documentStatusChanged');
    return { ok: true, return: data };
  });

/** Closing without a refund: a 409 is a return that is not received or has nothing due. */
export const waiveReturnRefund = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({ id: idSchema, note: z.string().trim().min(1).max(500) }),
  )
  .handler(async ({ context, data: { id, note } }): Promise<Saved> => {
    const { data, error, response } = await context.api.POST(
      '/returns/{id}/waive-refund',
      { params: { path: { id } }, body: { note } },
    );
    if (!data) return waiveFailure(response, error);
    return { ok: true, return: data };
  });

export const cancelReturn = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Saved> => {
    const { data, response } = await context.api.POST('/returns/{id}/cancel', {
      params: { path: { id } },
    });
    if (!data) return failure(response, 'documentStatusChanged');
    return { ok: true, return: data };
  });
