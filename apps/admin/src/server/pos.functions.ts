import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import {
  DISCOUNT_REASONS,
  MAX_COUPON_INPUT,
  MAX_DISCOUNT_NOTE,
} from '#/pos/discount';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure, stockFailure } from './failure';

export type PosProduct = ApiSchemas['PosProduct'];
export type PosSale = ApiSchemas['PosSale'];
export type PosPaymentMethod = ApiSchemas['PosPaymentMethod'];
export type PosQuote = ApiSchemas['PosQuote'];
export type DiscountApproval = ApiSchemas['DiscountApproval'];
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

const positiveMoneySchema = z.string().regex(/^[1-9]\d{0,10}$/);

const discountSchema = z
  .object({
    percent: z.number().int().min(1).max(100).optional(),
    amount: positiveMoneySchema.optional(),
    reason: z.enum(DISCOUNT_REASONS),
    note: z.string().trim().min(1).max(MAX_DISCOUNT_NOTE).optional(),
  })
  .refine((d) => (d.percent === undefined) !== (d.amount === undefined))
  .refine((d) => d.reason !== 'other' || d.note !== undefined);

/** What is on the ticket, the same for its quote and its sale. */
const ticketFields = {
  locationId: idSchema,
  lines: z
    .array(
      z.object({
        variantId: idSchema,
        qty: z.number().int().min(1).max(1000),
        discount: discountSchema.optional(),
      }),
    )
    .max(100)
    .refine(
      (lines) => new Set(lines.map((l) => l.variantId)).size === lines.length,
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
          fee: positiveMoneySchema.optional(),
          discount: discountSchema.optional(),
        })
        .refine(
          (b) =>
            new Set(b.components.map((c) => c.variantId)).size ===
            b.components.length,
        ),
    )
    .max(20),
  discount: discountSchema.optional(),
  couponCode: z.string().trim().min(1).max(MAX_COUPON_INPUT).optional(),
};

function lineCountFits(data: { lines: unknown[]; bouquets: unknown[] }) {
  const count = data.lines.length + data.bouquets.length;
  return count >= 1 && count <= 100;
}

/** The totals of a ticket with discounts, fees or a promo code, computed as the sale will; writes nothing. */
export const quotePosTicket = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object(ticketFields).refine(lineCountFits))
  .handler(
    async ({
      context,
      data: body,
    }): Promise<{ ok: true; quote: PosQuote } | Failure> => {
      const { data, response } = await context.api.POST('/pos/quote', { body });
      if (data) return { ok: true, quote: data };
      // The only 409 is a variant that is no longer for sale.
      return failure(response, 'saleRejected');
    },
  );

/**
 * A manager approves a discount above the limit with their own email and
 * password. The password goes to the API and nowhere else; the cashier stays
 * signed in and no session of the manager is opened.
 */
export const approvePosDiscount = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  // Loose on purpose, as in `login`: the API validates the credentials.
  .validator(
    z.object({
      locationId: idSchema,
      email: z.string().max(1000),
      password: z.string().max(1000),
      percent: z.number().int().min(1).max(100),
    }),
  )
  .handler(
    async ({
      context,
      data: body,
    }): Promise<{ ok: true; approval: DiscountApproval } | Failure> => {
      const { data, error, response } = await context.api.POST(
        '/pos/discount-approvals',
        { body },
      );
      if (data) return { ok: true, approval: data };
      if (response.status === 429)
        return { ok: false, error: 'tooManyAttempts' };
      if (
        response.status === 400 ||
        (response.status === 403 && error?.code === 'approver_not_recognized')
      ) {
        return { ok: false, error: 'approverNotRecognized' };
      }
      if (response.status === 403 && error?.code === 'approver_not_allowed') {
        return { ok: false, error: 'approverNotAllowed' };
      }
      return failure(response);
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
        ...ticketFields,
        /** The approval of a manager, when the discount is above the limit. */
        approvalId: idSchema.optional(),
        paymentMethod: z.enum(['pos_cash', 'pos_card']),
        expectedTotal: z.string().regex(/^\d{1,11}$/),
        /** The cash due shown; for `pos_cash` only. */
        expectedCashDue: z
          .string()
          .regex(/^\d{1,11}$/)
          .optional(),
      })
      .refine(lineCountFits),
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
      if (response.status === 403 && error?.code === 'discount_over_limit') {
        return { ok: false, error: 'discountOverLimit' };
      }
      if (response.status === 409 && error?.code === 'COUPON_NOT_APPLICABLE') {
        return { ok: false, error: 'couponNotApplicable' };
      }
      if (response.status === 409 && error?.code === 'pos_total_zero') {
        return { ok: false, error: 'saleTotalZero' };
      }
      // A 409 is short stock, a variant not for sale or a key used at another store.
      return stockFailure(response, error, 'saleRejected');
    },
  );
