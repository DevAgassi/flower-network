import { z } from 'zod';

/**
 * Body of every error response (Nest's default format): validation (400),
 * authentication (401), rate limits (429) and others.
 */
export const apiErrorSchema = z
  .object({
    statusCode: z.number().int().meta({ example: 401 }),
    message: z
      .union([z.string(), z.array(z.string())])
      .meta({ description: 'One message, or one per problem (validation)' }),
    error: z.string().optional().meta({ example: 'Unauthorized' }),
    code: z.string().optional().meta({
      description: 'Machine-readable reason, set by some conflicts',
      example: 'currency_locked',
    }),
    total: z.string().optional().meta({
      description:
        'The computed total in minor units, set by the pos_total_changed conflict',
    }),
    cashDue: z.string().optional().meta({
      description:
        'The total rounded to the cash rounding step of the shift, minor units; set by the pos_total_changed conflict (POS-07)',
    }),
    reason: z.string().optional().meta({
      description:
        'Why a coupon code gives nothing: a `PromotionReason` or, at the counter, `no_discount`; set by the COUPON_NOT_APPLICABLE conflict',
    }),
    discountPercent: z.number().int().optional().meta({
      description:
        'The share of the ticket the manual discounts take off, whole percent; set by discount_over_limit (POS-06)',
    }),
    limitPercent: z.number().int().optional().meta({
      description:
        'The share the cashier may take off alone, whole percent; set by discount_over_limit (POS-06)',
    }),
    shiftId: z.uuid().optional().meta({
      description: 'The open shift, set by the shift_already_open conflict',
    }),
    expectedCash: z.string().optional().meta({
      description:
        'The expected cash in the drawer in minor units, set by the insufficient_cash conflict',
    }),
    refundable: z.string().optional().meta({
      description:
        'What can still be refunded for the reason, in minor units, set by the refund_limit_exceeded conflict',
    }),
    refundId: z.uuid().optional().meta({
      description:
        'The refund left pending, set by the refund_outcome_unknown error: resolve it once the provider is checked',
    }),
    items: z
      .array(
        z.object({
          locationId: z.uuid().optional(),
          variantId: z.uuid().optional(),
          batchId: z.uuid().optional(),
          orderItemId: z.uuid().optional(),
          available: z.number().int().optional(),
          returnable: z.number().int().optional(),
          requested: z.number().int(),
        }),
      )
      .optional()
      .meta({
        description:
          'Lines that are short: `available` for insufficient_stock and insufficient_batch_stock conflicts; `orderItemId` and `returnable` (pieces still open for a return) for return_qty_exceeded',
      }),
    orderItemIds: z.array(z.uuid()).optional().meta({
      description:
        'Order lines that cannot be restocked, set by the not_restockable error',
    }),
    problems: z
      .array(
        z.object({
          locale: z.string().nullable().meta({
            description: 'Language of the version; null for the default one',
          }),
          path: z.string().meta({
            description: 'Field of the content',
            example: 'blocks.2.items.0.answer',
          }),
          blockId: z.uuid().nullable(),
          problem: z.string().meta({ example: 'empty' }),
        }),
      )
      .optional()
      .meta({
        description:
          'What keeps a content page from being published, set by the page_not_ready conflict',
      }),
  })
  .meta({ id: 'ApiError' });
