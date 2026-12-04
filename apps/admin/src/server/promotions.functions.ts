import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure } from './failure';

export type Promotion = ApiSchemas['Promotion'];
export type PromotionSummary = ApiSchemas['PromotionSummary'];
export type PromotionInput = ApiSchemas['PromotionInput'];
export type CouponCode = ApiSchemas['CouponCode'];
export type PromotionPage = {
  items: PromotionSummary[];
  nextCursor: string | null;
};
export type CouponCodePage = { items: CouponCode[]; nextCursor: string | null };
export type ProductName = { id: string; name: string };

// Validators mirror apps/api/src/pricing/promotions.contract.ts.
const idSchema = z.uuid();
// Minor units of the network currency as a string; the API checks > 0 and the maximum.
const moneySchema = z.string().regex(/^[0-9]{1,11}$/);
const idListSchema = z.array(idSchema).min(1).max(100);
const percentSchema = z.number().int().min(1).max(100);
const datetimeSchema = z.iso.datetime({ offset: true });
const usageLimitSchema = z.number().int().min(1);

const ruleSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('item_total'), minAmount: moneySchema }),
  z.object({ type: z.literal('product'), productIds: idListSchema }),
  z.object({ type: z.literal('taxon'), taxonIds: idListSchema }),
  z.object({ type: z.literal('location'), locationIds: idListSchema }),
]);

const actionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('order_discount'),
    percent: percentSchema.optional(),
    amount: moneySchema.optional(),
  }),
  z.object({
    type: z.literal('line_discount'),
    percent: percentSchema.optional(),
    amountPerUnit: moneySchema.optional(),
  }),
  z.object({ type: z.literal('free_shipping') }),
]);

const promotionBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).nullish(),
  active: z.boolean(),
  startsAt: datetimeSchema.nullish(),
  expiresAt: datetimeSchema.nullish(),
  usageLimit: usageLimitSchema.nullish(),
  rules: z.array(ruleSchema).max(4),
  actions: z.array(actionSchema).min(1).max(3),
});

const codeSchema = z.string().regex(/^[A-Z0-9][A-Z0-9_-]{2,31}$/);

export const listPromotions = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({ active: z.boolean().optional(), cursor: idSchema.optional() }),
  )
  .handler(
    async ({ context, data: { active, cursor } }): Promise<PromotionPage> => {
      const { data, response } = await context.api.GET('/promotions', {
        params: {
          query: {
            cursor,
            active:
              active === undefined ? undefined : active ? 'true' : 'false',
          },
        },
      });
      if (data) return data;
      onUnauthorized(response);
      throw new Error(`API responded ${response.status}`);
    },
  );

/** One promotion, or null when the API answers 404. */
export const getPromotion = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Promotion | null> => {
    const { data, response } = await context.api.GET('/promotions/{id}', {
      params: { path: { id } },
    });
    if (data) return data;
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

export const createPromotion = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(promotionBodySchema)
  .handler(
    async ({
      context,
      data: body,
    }): Promise<{ ok: true; promotion: Promotion } | Failure> => {
      const { data, response } = await context.api.POST('/promotions', {
        body,
      });
      if (!data) return failure(response);
      return { ok: true, promotion: data };
    },
  );

/** PUT: the whole body replaces fields, rules and actions. */
export const updatePromotion = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema, body: promotionBodySchema }))
  .handler(
    async ({
      context,
      data: { id, body },
    }): Promise<{ ok: true; promotion: Promotion } | Failure> => {
      const { data, response } = await context.api.PUT('/promotions/{id}', {
        params: { path: { id } },
        body,
      });
      if (!data) return failure(response);
      return { ok: true, promotion: data };
    },
  );

export const listCodes = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema, cursor: idSchema.optional() }))
  .handler(
    async ({ context, data: { id, cursor } }): Promise<CouponCodePage> => {
      const { data, response } = await context.api.GET(
        '/promotions/{id}/codes',
        { params: { path: { id }, query: { cursor } } },
      );
      if (data) return data;
      onUnauthorized(response);
      throw new Error(`API responded ${response.status}`);
    },
  );

/** One code (`code`) or a batch of random ones (`batch`); the answer lists the created codes. */
export const createCodes = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z
      .object({
        id: idSchema,
        code: codeSchema.optional(),
        usageLimit: usageLimitSchema.optional(),
        batch: z
          .object({
            count: z.number().int().min(1).max(1000),
            prefix: z
              .string()
              .regex(/^[A-Z0-9]{0,10}$/)
              .optional(),
            usageLimit: usageLimitSchema.optional(),
          })
          .optional(),
      })
      .refine((v) => (v.code !== undefined) !== (v.batch !== undefined)),
  )
  .handler(
    async ({
      context,
      data: { id, ...body },
    }): Promise<{ ok: true; codes: CouponCode[] } | Failure> => {
      const { data, response } = await context.api.POST(
        '/promotions/{id}/codes',
        { params: { path: { id } }, body },
      );
      if (!data) return failure(response, 'couponCodeTaken');
      return { ok: true, codes: data.codes };
    },
  );

/** A 409 means the code was redeemed. */
export const deleteCode = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema, codeId: idSchema }))
  .handler(
    async ({
      context,
      data: { id, codeId },
    }): Promise<{ ok: true } | Failure> => {
      const { response } = await context.api.DELETE(
        '/promotions/{id}/codes/{codeId}',
        { params: { path: { id, codeId } } },
      );
      if (!response.ok) return failure(response, 'couponCodeUsed');
      return { ok: true };
    },
  );

/**
 * Names of products by id: one `GET /products/{id}` each, in parallel. A product
 * that no longer exists (404) is left out; the caller shows it as unknown.
 */
export const getProductsByIds = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ ids: z.array(idSchema).max(100) }))
  .handler(async ({ context, data: { ids } }): Promise<ProductName[]> => {
    const found = await Promise.all(
      ids.map(async (id): Promise<ProductName | null> => {
        const { data, response } = await context.api.GET('/products/{id}', {
          params: { path: { id } },
        });
        if (data) return { id: data.id, name: data.name };
        onUnauthorized(response);
        if (response.status === 404) return null;
        throw new Error(`API responded ${response.status}`);
      }),
    );
    return found.filter((product) => product !== null);
  });
