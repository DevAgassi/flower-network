import { z } from 'zod';
import { moneyAmount, moneyInput } from '../openapi/money.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { PROMOTION_REASONS } from './promotion-engine.js';
import type { PromotionAction, PromotionRule } from './promotion-engine.js';

/** Most ids one rule may list. */
export const MAX_RULE_IDS = 100;
/** Most codes one batch may create. */
export const MAX_CODE_BATCH = 1000;

/** Normalized coupon code: upper case; the `coupon_codes_code_format` check repeats it. */
export const COUPON_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;

/** Stable `code` of the `409` when a code is already taken. */
export const COUPON_CODE_TAKEN = 'COUPON_CODE_TAKEN';
/** Stable `code` of the `409` when a cart's code does not apply. */
export const COUPON_NOT_APPLICABLE = 'COUPON_NOT_APPLICABLE';

export const promotionReasonSchema = z.enum(PROMOTION_REASONS).meta({
  id: 'PromotionReason',
  description:
    'Why a coupon code does not apply: `not_found` (no such code), `inactive`, `not_started`, `expired`, `usage_limit_reached` (the promotion), `code_usage_limit_reached` (this code), `location_not_eligible`, `min_total_not_met`, `no_eligible_items`',
});

export const normalizedCouponCode = z
  .string()
  .transform((s) => s.trim().toUpperCase())
  .pipe(
    z
      .string()
      .regex(
        COUPON_CODE_PATTERN,
        '3–32 characters: A–Z, 0–9, "_" and "-", starting with a letter or digit',
      ),
  )
  .meta({
    description:
      'Coupon code, 3–32 characters A–Z 0–9 _ -; case does not matter, stored upper case',
    example: 'SPRING10',
  });

const positiveMoney = moneyInput
  .refine((v) => v > 0n, 'The amount must be positive')
  .meta({
    description: 'Positive amount in minor units as a string',
    example: '1500',
  });

const idList = z.array(z.uuid()).min(1).max(MAX_RULE_IDS);

const percent = z.number().int().min(1).max(100).meta({
  description: 'Whole percent, 1–100; rounds half up to the minor unit',
});

// ---- request: rules and actions (one schema per type; stored config is parsed with them too)

export const itemTotalRuleSchema = z
  .object({ type: z.literal('item_total'), minAmount: positiveMoney })
  .meta({ id: 'ItemTotalRuleInput' });
export const productRuleSchema = z
  .object({ type: z.literal('product'), productIds: idList })
  .meta({ id: 'ProductRuleInput' });
export const taxonRuleSchema = z
  .object({ type: z.literal('taxon'), taxonIds: idList })
  .meta({ id: 'TaxonRuleInput' });
export const locationRuleSchema = z
  .object({ type: z.literal('location'), locationIds: idList })
  .meta({ id: 'LocationRuleInput' });

export const promotionRuleInputSchema = z
  .discriminatedUnion('type', [
    itemTotalRuleSchema,
    productRuleSchema,
    taxonRuleSchema,
    locationRuleSchema,
  ])
  .meta({
    id: 'PromotionRuleInput',
    description:
      '`item_total`: the items sum before discounts is at least `minAmount`; `product` / `taxon`: a line is in the list (a taxon covers its subtree), they also select the lines of `line_discount`; `location`: the cart store is in the list',
  });

const exactlyOne = (keys: string[]) => (v: Record<string, unknown>) =>
  keys.filter((k) => v[k] !== undefined).length === 1;

export const orderDiscountActionSchema = z
  .object({
    type: z.literal('order_discount'),
    percent: percent.optional(),
    amount: positiveMoney.optional(),
  })
  .refine(exactlyOne(['percent', 'amount']), 'Give either percent or amount')
  .meta({ id: 'OrderDiscountActionInput' });
export const lineDiscountActionSchema = z
  .object({
    type: z.literal('line_discount'),
    percent: percent.optional(),
    amountPerUnit: positiveMoney.optional(),
  })
  .refine(
    exactlyOne(['percent', 'amountPerUnit']),
    'Give either percent or amountPerUnit',
  )
  .meta({ id: 'LineDiscountActionInput' });
export const freeShippingActionSchema = z
  .object({ type: z.literal('free_shipping') })
  .meta({ id: 'FreeShippingActionInput' });

export const promotionActionInputSchema = z
  .discriminatedUnion('type', [
    orderDiscountActionSchema,
    lineDiscountActionSchema,
    freeShippingActionSchema,
  ])
  .meta({
    id: 'PromotionActionInput',
    description:
      '`order_discount`: percent of the lines after their discounts, or a fixed amount; `line_discount`: percent of each eligible line, or `amountPerUnit` × quantity; `free_shipping`: the delivery cost, taken at placement',
  });

export type PromotionRuleInput = z.infer<typeof promotionRuleInputSchema>;
export type PromotionActionInput = z.infer<typeof promotionActionInputSchema>;

const unique = (items: { type: string }[]) =>
  new Set(items.map((i) => i.type)).size === items.length;

const datetime = z.iso.datetime({ offset: true });

export const promotionInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).nullish(),
    active: z.boolean(),
    startsAt: datetime.nullish(),
    expiresAt: datetime.nullish(),
    usageLimit: z.number().int().min(1).nullish().meta({
      description: 'Most uses over all codes; omit for unlimited',
    }),
    rules: z
      .array(promotionRuleInputSchema)
      .max(4)
      .refine(unique, 'At most one rule of each type'),
    actions: z
      .array(promotionActionInputSchema)
      .min(1)
      .max(3)
      .refine(unique, 'At most one action of each type'),
  })
  .refine(
    (v) =>
      !v.startsAt ||
      !v.expiresAt ||
      new Date(v.startsAt).getTime() < new Date(v.expiresAt).getTime(),
    { message: 'startsAt must be before expiresAt', path: ['expiresAt'] },
  )
  .meta({ id: 'PromotionInput' });
export type PromotionInput = z.infer<typeof promotionInputSchema>;

// ---- stored config <-> engine types

/** The `config` column of a rule: the input without `type`, bigints as decimal strings. */
export function ruleConfig(rule: PromotionRuleInput): Record<string, unknown> {
  const { type: _type, ...config } = rule;
  return jsonSafe(config);
}

/** The `config` column of an action. */
export function actionConfig(
  action: PromotionActionInput,
): Record<string, unknown> {
  const { type: _type, ...config } = action;
  return jsonSafe(config);
}

function jsonSafe(config: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(config)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, typeof v === 'bigint' ? v.toString() : v]),
  );
}

/** Stored rule → engine rule; throws when the stored config is invalid (data corruption). */
export function parseStoredRule(type: string, config: unknown): PromotionRule {
  const rule = promotionRuleInputSchema.parse({
    type,
    ...(config as object),
  });
  return rule;
}

/** Stored action → engine action. */
export function parseStoredAction(
  type: string,
  config: unknown,
): PromotionAction {
  const action = promotionActionInputSchema.parse({
    type,
    ...(config as object),
  });
  return toEngineAction(action);
}

export function toEngineAction(action: PromotionActionInput): PromotionAction {
  switch (action.type) {
    case 'free_shipping':
      return { type: 'free_shipping' };
    case 'order_discount':
      return {
        type: 'order_discount',
        discount:
          action.percent !== undefined
            ? { percent: action.percent }
            : { amount: action.amount! },
      };
    case 'line_discount':
      return {
        type: 'line_discount',
        discount:
          action.percent !== undefined
            ? { percent: action.percent }
            : { amount: action.amountPerUnit! },
      };
  }
}

// ---- responses

const ruleDtoSchema = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('item_total'), minAmount: moneyAmount }),
    z.object({ type: z.literal('product'), productIds: z.array(z.uuid()) }),
    z.object({ type: z.literal('taxon'), taxonIds: z.array(z.uuid()) }),
    z.object({
      type: z.literal('location'),
      locationIds: z.array(z.uuid()),
    }),
  ])
  .meta({ id: 'PromotionRule' });

const actionDtoSchema = z
  .discriminatedUnion('type', [
    z.object({
      type: z.literal('order_discount'),
      percent: z.number().int().optional(),
      amount: moneyAmount.optional(),
    }),
    z.object({
      type: z.literal('line_discount'),
      percent: z.number().int().optional(),
      amountPerUnit: moneyAmount.optional(),
    }),
    z.object({ type: z.literal('free_shipping') }),
  ])
  .meta({ id: 'PromotionAction' });

const promotionFields = {
  id: z.uuid(),
  name: z.string(),
  active: z.boolean(),
  startsAt: z.iso.datetime().nullable(),
  expiresAt: z.iso.datetime().nullable(),
  usageLimit: z.number().int().nullable(),
  usageCount: z.number().int().min(0).meta({
    description: 'Redemptions not released (cancelled orders free their use)',
  }),
  codeCount: z.number().int().min(0),
};

export const promotionSummarySchema = z
  .object(promotionFields)
  .meta({ id: 'PromotionSummary' });
export type PromotionSummaryDto = z.infer<typeof promotionSummarySchema>;

export const promotionSchema = z
  .object({
    ...promotionFields,
    description: z.string().nullable(),
    rules: z.array(ruleDtoSchema),
    actions: z.array(actionDtoSchema),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Promotion' });
export type PromotionDto = z.infer<typeof promotionSchema>;

export const promotionPageSchema = pageSchema(
  promotionSummarySchema,
  'PromotionPage',
);
export type PromotionPageDto = z.infer<typeof promotionPageSchema>;

export const listPromotionsQuerySchema = z.object({
  ...paginationQuery,
  active: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type ListPromotionsQuery = z.infer<typeof listPromotionsQuerySchema>;

export const listCodesQuerySchema = z.object({ ...paginationQuery });
export type ListCodesQuery = z.infer<typeof listCodesQuerySchema>;

export const promotionIdSchema = z.uuid();

export const couponCodeSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    usageLimit: z.number().int().nullable(),
    usageCount: z.number().int().min(0),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'CouponCode' });
export type CouponCodeDto = z.infer<typeof couponCodeSchema>;

export const couponCodePageSchema = pageSchema(
  couponCodeSchema,
  'CouponCodePage',
);

const usageLimit = z.number().int().min(1).optional().meta({
  description: 'Most uses of one code; omit for unlimited',
});

export const createCodesRequestSchema = z
  .object({
    code: normalizedCouponCode.optional(),
    usageLimit,
    batch: z
      .object({
        count: z.number().int().min(1).max(MAX_CODE_BATCH),
        prefix: z
          .string()
          .regex(/^[A-Z0-9]{0,10}$/)
          .optional()
          .meta({
            description: 'Up to 10 characters A–Z 0–9; 10 random ones follow',
          }),
        usageLimit,
      })
      .optional()
      .meta({
        description:
          'Random codes; instead of `code`. Each gets the batch `usageLimit`',
      }),
  })
  .refine(
    (v) => (v.code !== undefined) !== (v.batch !== undefined),
    'Give either code or batch',
  )
  .refine(
    (v) => v.batch === undefined || v.usageLimit === undefined,
    'With batch, set usageLimit inside batch',
  )
  .meta({ id: 'CreateCouponCodesRequest' });
export type CreateCodesRequest = z.infer<typeof createCodesRequestSchema>;

export const createdCodesSchema = z
  .object({ codes: z.array(couponCodeSchema) })
  .meta({ id: 'CreatedCouponCodes' });
export type CreatedCodesDto = z.infer<typeof createdCodesSchema>;
