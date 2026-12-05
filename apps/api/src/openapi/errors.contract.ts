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
    items: z
      .array(
        z.object({
          locationId: z.uuid().optional(),
          variantId: z.uuid().optional(),
          batchId: z.uuid().optional(),
          available: z.number().int(),
          requested: z.number().int(),
        }),
      )
      .optional()
      .meta({
        description:
          'Lines that are short, set by insufficient_stock and insufficient_batch_stock conflicts',
      }),
  })
  .meta({ id: 'ApiError' });
