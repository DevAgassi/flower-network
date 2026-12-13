import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure, stockFailure } from './failure';

export type PosPickup = ApiSchemas['PosPickup'];
export type PosPickupPage = ApiSchemas['PosPickupPage'];
export type PickupOrder = ApiSchemas['StaffOrder'];
export type PosHandover = ApiSchemas['PosHandover'];

// Validators mirror apps/api/src/pos/pos.contract.ts and orders.contract.ts.
const idSchema = z.uuid();
const orderNumberSchema = z.string().regex(/^R[0-9]{9}$/);

/** Ready pickup orders of a store; `q` matches the number, a name or a phone. */
export const listPosPickups = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      locationId: idSchema,
      q: z.string().trim().min(1).max(100).optional(),
      cursor: idSchema.optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { locationId, ...query },
    }): Promise<PosPickupPage> => {
      const { data, response } = await context.api.GET(
        '/pos/locations/{locationId}/pickups',
        { params: { path: { locationId }, query } },
      );
      if (data) return data;
      onUnauthorized(response);
      throw new Error(`API responded ${response.status}`);
    },
  );

export type PickupOrderResult = { ok: true; order: PickupOrder } | Failure;

/** The order card of a pickup: lines, recipient, card message, totals. */
export const getPickupOrder = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ number: orderNumberSchema }))
  .handler(async ({ context, data }): Promise<PickupOrderResult> => {
    const { data: order, response } = await context.api.GET(
      '/orders/{number}',
      { params: { path: { number: data.number } } },
    );
    if (order) return { ok: true, order };
    return failure(response);
  });

/** Why a handover was refused with nothing written and the order should be reloaded. */
export type HandoverRefusal = 'notReady' | 'paymentRequired' | 'alreadyPaid';

export type HandoverResult =
  | { ok: true; handover: PosHandover }
  /** The outstanding amount differs from the one shown; `total` and `cashDue` are the new ones, minor units. */
  | { ok: false; error: 'totalChanged'; total: string; cashDue: string }
  | { ok: false; error: HandoverRefusal }
  | Failure;

/**
 * Hands a ready pickup order over. An unpaid order needs `payment` with the
 * outstanding amount shown (minor units, as a string); a paid one must not have it.
 */
export const handOverPickup = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      number: orderNumberSchema,
      payment: z
        .object({
          method: z.enum(['pos_cash', 'pos_card']),
          amount: z.string().regex(/^\d{1,11}$/),
          /** The cash due shown; for `pos_cash` only. */
          cashDue: z
            .string()
            .regex(/^\d{1,11}$/)
            .optional(),
        })
        .optional(),
    }),
  )
  .handler(
    async ({ context, data: { number, payment } }): Promise<HandoverResult> => {
      const { data, error, response } = await context.api.POST(
        '/pos/pickups/{number}/handover',
        {
          params: { path: { number } },
          body: payment ? { payment } : {},
        },
      );
      if (data) return { ok: true, handover: data };
      if (response.status === 409) {
        switch (error?.code) {
          case 'pos_total_changed':
            if (error.total !== undefined) {
              return {
                ok: false,
                error: 'totalChanged',
                total: error.total,
                cashDue: error.cashDue ?? error.total,
              };
            }
            break;
          case 'cash_rounds_to_zero':
            return { ok: false, error: 'cashRoundsToZero' };
          case 'pickup_not_ready':
            return { ok: false, error: 'notReady' };
          case 'payment_required':
            return { ok: false, error: 'paymentRequired' };
          case 'order_already_paid':
            return { ok: false, error: 'alreadyPaid' };
          case 'shift_not_open':
            return { ok: false, error: 'shiftNotOpen' };
        }
      }
      // Any other 409 is short stock.
      return stockFailure(response, error, 'saleRejected');
    },
  );
