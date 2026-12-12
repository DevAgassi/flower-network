import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, refundFailure } from './failure';

export type Refund = ApiSchemas['Refund'];
export type RefundState = ApiSchemas['RefundState'];
export type RefundReason = ApiSchemas['RefundReason'];
export type RefundablePayment = ApiSchemas['RefundablePayment'];
export type OrderRefunds = ApiSchemas['OrderRefunds'];
export type RefundPage = { items: Refund[]; nextCursor: string | null };
export type RefundDueOrder = ApiSchemas['OrderSummary'];
export type RefundDuePage = {
  items: RefundDueOrder[];
  nextCursor: string | null;
};

// Validators mirror apps/api/src/payments/refunds.contract.ts.
const idSchema = z.uuid();
const orderNumberSchema = z.string().regex(/^R[0-9]{9}$/);
const stateSchema = z.enum(['pending', 'completed', 'failed']);
const reasonSchema = z.enum([
  'return',
  'order_cancelled',
  'overpayment',
  'compensation',
]);
const noteSchema = z.string().trim().min(1).max(500);
// Minor units as a string, as the API takes them (the screen has parsed the text already).
const moneySchema = z.string().regex(/^\d{1,11}$/);

export type RefundResult = { ok: true; refund: Refund } | Failure;

export const listRefunds = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      state: stateSchema.optional(),
      locationId: idSchema.optional(),
      orderNumber: orderNumberSchema.optional(),
      returnId: idSchema.optional(),
      cursor: idSchema.optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  )
  .handler(async ({ context, data: query }): Promise<RefundPage> => {
    const { data, response } = await context.api.GET('/refunds', {
      params: { query },
    });
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

/** One refund, or null when the API answers 404. */
export const getRefund = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Refund | null> => {
    const { data, response } = await context.api.GET('/refunds/{id}', {
      params: { path: { id } },
    });
    if (data) return data;
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

/** The refunds of an order and its payments with what is left to refund; null when there is no such order. */
export const getOrderRefunds = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ number: orderNumberSchema }))
  .handler(
    async ({ context, data: { number } }): Promise<OrderRefunds | null> => {
      const { data, response } = await context.api.GET(
        '/orders/{number}/refunds',
        { params: { path: { number } } },
      );
      if (data) return data;
      onUnauthorized(response);
      if (response.status === 404) return null;
      throw new Error(`API responded ${response.status}`);
    },
  );

/** Orders that still owe the customer money (cancelled or expired and not refunded in full, or paid above the total). */
export const listRefundDueOrders = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      locationId: idSchema.optional(),
      cursor: idSchema.optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  )
  .handler(async ({ context, data }): Promise<RefundDuePage> => {
    const { data: page, response } = await context.api.GET('/orders', {
      params: { query: { ...data, refundDue: 'true' } },
    });
    if (page) return page;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

/**
 * Refunds one payment. `idempotencyKey` is one UUID per opened form: a repeat
 * with the same key returns the first refund and never calls the provider
 * again. A provider that does not answer is `refundOutcomeUnknown` with the
 * pending refund's id.
 */
export const createRefund = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      orderNumber: orderNumberSchema,
      idempotencyKey: idSchema,
      paymentId: idSchema,
      amount: moneySchema,
      reason: reasonSchema,
      returnId: idSchema.optional(),
      note: noteSchema.optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { orderNumber, idempotencyKey, ...body },
    }): Promise<RefundResult> => {
      const { data, error, response } = await context.api.POST(
        '/orders/{number}/refunds',
        {
          params: {
            path: { number: orderNumber },
            header: { 'Idempotency-Key': idempotencyKey },
          },
          body,
        },
      );
      if (data) return { ok: true, refund: data };
      return refundFailure(response, error);
    },
  );

/** Records what the provider's cabinet shows for a pending refund; works once. */
export const resolveRefund = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      outcome: z.enum(['completed', 'failed']),
      note: noteSchema,
      providerRef: z.string().trim().min(1).max(200).optional(),
    }),
  )
  .handler(
    async ({ context, data: { id, ...body } }): Promise<RefundResult> => {
      const { data, error, response } = await context.api.POST(
        '/refunds/{id}/resolve',
        { params: { path: { id } }, body },
      );
      if (data) return { ok: true, refund: data };
      return refundFailure(response, error);
    },
  );
