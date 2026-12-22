import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { ORDER_CHANNELS, ORDER_STATES } from '#/orders/actions';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure } from './failure';

export type StaffOrder = ApiSchemas['StaffOrder'];
export type OrderSummary = ApiSchemas['OrderSummary'];
export type OrderPage = { items: OrderSummary[]; nextCursor: string | null };
export type StateChange = ApiSchemas['StateChange'];
export type OrderDetails = {
  order: StaffOrder;
  history: StateChange[];
  payments: ApiSchemas['RefundablePayment'][];
  refunds: ApiSchemas['Refund'][];
  returns: ApiSchemas['ReturnAuthorizationSummary'][];
};

// Validators mirror apps/api/src/orders/orders.contract.ts.
const idSchema = z.uuid();
const orderNumberSchema = z.string().regex(/^R[0-9]{9}$/);

/** The orders of the user's stores, newest first. */
export const listOrders = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      q: z.string().trim().min(1).max(100).optional(),
      locationId: idSchema.optional(),
      state: z.enum(ORDER_STATES).optional(),
      channel: z.enum(ORDER_CHANNELS).optional(),
      cursor: idSchema.optional(),
    }),
  )
  .handler(async ({ context, data: query }): Promise<OrderPage> => {
    const { data, response } = await context.api.GET('/orders', {
      params: { query },
    });
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

/** One order with its history, payments, refunds and returns; null when there is no such order in the user's stores. */
export const getOrderDetails = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ number: orderNumberSchema }))
  .handler(
    async ({ context, data: { number } }): Promise<OrderDetails | null> => {
      const params = { path: { number } };
      const [order, history, money, returns] = await Promise.all([
        context.api.GET('/orders/{number}', { params }),
        context.api.GET('/orders/{number}/history', { params }),
        context.api.GET('/orders/{number}/refunds', { params }),
        // At most one return per piece: 200 is more than an order has.
        context.api.GET('/returns', {
          params: { query: { orderNumber: number, limit: 200 } },
        }),
      ]);
      for (const { response } of [order, history, money, returns]) {
        onUnauthorized(response);
      }
      // The route already asked for orders:read, so a 403 is an order of
      // another store: trying again would never help.
      if (order.response.status === 404 || order.response.status === 403) {
        return null;
      }
      if (!order.data || !history.data || !money.data || !returns.data) {
        const failed = [order, history, money, returns].find((r) => !r.data);
        throw new Error(`API responded ${failed?.response.status}`);
      }
      return {
        order: order.data,
        history: history.data.items,
        payments: money.data.payments,
        refunds: money.data.refunds,
        returns: returns.data.items,
      };
    },
  );

/** Why the API refused a step (409); messages under `orders.errors`. */
export type MoveConflict = 'stale' | 'paymentRequired' | 'insufficientStock';
export type MoveResult =
  | { ok: true; order: StaffOrder }
  | { ok: false; error: MoveConflict }
  | Failure;

/** The refusals the API names with a `code`; any other 409 means someone else moved the order first. */
const CONFLICTS: Record<string, MoveConflict> = {
  payment_required: 'paymentRequired',
  insufficient_stock: 'insufficientStock',
};

function moveFailure(
  response: Response,
  error: { code?: string } | undefined,
): Exclude<MoveResult, { ok: true }> {
  if (response.status !== 409) return failure(response);
  const code = error?.code;
  return {
    ok: false,
    error:
      code !== undefined && Object.hasOwn(CONFLICTS, code)
        ? CONFLICTS[code]
        : 'stale',
  };
}

/** One step of the order workflow; the shipment moves with it. */
export const transitionOrder = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      number: orderNumberSchema,
      event: z.enum([
        'confirm',
        'start_assembly',
        'mark_ready',
        'dispatch',
        'complete',
      ]),
    }),
  )
  .handler(async ({ context, data }): Promise<MoveResult> => {
    const {
      data: order,
      error,
      response,
    } = await context.api.POST('/orders/{number}/transitions', {
      params: { path: { number: data.number } },
      body: { event: data.event },
    });
    if (order) return { ok: true, order };
    return moveFailure(response, error);
  });

/** Cancels the order: the goods go back on sale, the money is refunded separately. */
export const cancelOrder = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ number: orderNumberSchema }))
  .handler(async ({ context, data: { number } }): Promise<MoveResult> => {
    const {
      data: order,
      error,
      response,
    } = await context.api.POST('/orders/{number}/cancel', {
      params: { path: { number } },
    });
    if (order) return { ok: true, order };
    return moveFailure(response, error);
  });
