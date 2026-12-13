import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, stockFailure } from './failure';

export type PosProduct = ApiSchemas['PosProduct'];
export type PosSale = ApiSchemas['PosSale'];
export type PosPaymentMethod = ApiSchemas['PosPaymentMethod'];
export type PosProductPage = {
  items: PosProduct[];
  nextCursor: string | null;
};

// Validators mirror apps/api/src/pos/pos.contract.ts.
const idSchema = z.uuid();

/** Products the counter of a store can sell; `q` matches the name or the SKU. */
export const searchPosProducts = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      locationId: idSchema,
      q: z.string().trim().min(1).max(100).optional(),
      /** The bouquet builder lists only components: `none`. */
      kitType: z.enum(['none', 'stocked', 'made_to_order']).optional(),
      cursor: idSchema.optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { locationId, ...query },
    }): Promise<PosProductPage> => {
      const { data, response } = await context.api.GET(
        '/pos/locations/{locationId}/products',
        { params: { path: { locationId }, query } },
      );
      if (data) return data;
      onUnauthorized(response);
      throw new Error(`API responded ${response.status}`);
    },
  );

export type SaleResult =
  | { ok: true; sale: PosSale }
  /** The computed total differs from the one shown; nothing was written. `total` and `cashDue` (the total rounded to the shift's step) are the new ones, minor units. */
  | { ok: false; error: 'totalChanged'; total: string; cashDue: string }
  | Failure;

/**
 * Completes a counter sale. `idempotencyKey` is one UUID per ticket: a repeat
 * with the same key returns the first sale instead of selling twice.
 * `expectedTotal` is in minor units, as a string.
 */
export const completePosSale = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z
      .object({
        idempotencyKey: idSchema,
        locationId: idSchema,
        lines: z
          .array(
            z.object({
              variantId: idSchema,
              qty: z.number().int().min(1).max(1000),
            }),
          )
          .max(100)
          .refine(
            (lines) =>
              new Set(lines.map((l) => l.variantId)).size === lines.length,
          ),
        bouquets: z
          .array(
            z
              .object({
                name: z.string().trim().min(1).max(100),
                qty: z.number().int().min(1).max(100),
                components: z
                  .array(
                    z.object({
                      variantId: idSchema,
                      qty: z.number().int().min(1).max(1000),
                    }),
                  )
                  .min(1)
                  .max(50),
              })
              .refine(
                (b) =>
                  new Set(b.components.map((c) => c.variantId)).size ===
                  b.components.length,
              ),
          )
          .max(20),
        paymentMethod: z.enum(['pos_cash', 'pos_card']),
        expectedTotal: z.string().regex(/^\d{1,11}$/),
        /** The cash due shown; for `pos_cash` only. */
        expectedCashDue: z
          .string()
          .regex(/^\d{1,11}$/)
          .optional(),
      })
      .refine((data) => {
        const count = data.lines.length + data.bouquets.length;
        return count >= 1 && count <= 100;
      }),
  )
  .handler(
    async ({
      context,
      data: { idempotencyKey, ...body },
    }): Promise<SaleResult> => {
      const { data, error, response } = await context.api.POST('/pos/sales', {
        params: { header: { 'Idempotency-Key': idempotencyKey } },
        body,
      });
      if (data) return { ok: true, sale: data };
      if (
        response.status === 409 &&
        error?.code === 'pos_total_changed' &&
        error.total !== undefined
      ) {
        return {
          ok: false,
          error: 'totalChanged',
          total: error.total,
          cashDue: error.cashDue ?? error.total,
        };
      }
      if (response.status === 409 && error?.code === 'cash_rounds_to_zero') {
        return { ok: false, error: 'cashRoundsToZero' };
      }
      if (response.status === 409 && error?.code === 'shift_not_open') {
        return { ok: false, error: 'shiftNotOpen' };
      }
      // A 409 is short stock, a variant not for sale or a key used at another store.
      return stockFailure(response, error, 'saleRejected');
    },
  );
