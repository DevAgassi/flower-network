import { z } from 'zod';
import { kitTypeSchema } from '../catalog/catalog.contract.js';
import { moneyAmount, moneyInput } from '../openapi/money.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { staffOrderSchema } from '../orders/orders.contract.js';
import { staffPaymentSchema } from '../payments/payments.contract.js';

/** Header that carries the idempotency key of a counter sale. */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';

export const idempotencyKeySchema = z.uuid();
export const posLocationIdSchema = z.uuid();

/** Tickets: 1–100 lines (POS-01). */
export const MAX_POS_LINES = 100;
/** Pieces of one line. */
export const MAX_POS_QTY = 1000;

export const posPaymentMethodSchema = z.enum(['pos_cash', 'pos_card']).meta({
  id: 'PosPaymentMethod',
  description:
    "`pos_cash`: cash at the counter; `pos_card`: the shop's bank terminal",
});

export const posSaleRequestSchema = z
  .object({
    locationId: z.uuid().meta({
      description:
        'The store the sale is made at; an active store, not a warehouse',
    }),
    lines: z
      .array(
        z.object({
          variantId: z.uuid(),
          qty: z.number().int().min(1).max(MAX_POS_QTY),
        }),
      )
      .min(1)
      .max(MAX_POS_LINES)
      .meta({ description: 'The ticket; no variant twice' }),
    paymentMethod: posPaymentMethodSchema,
    expectedTotal: moneyInput.meta({
      description:
        'The total the cashier showed the customer, minor units; the sale is refused (`pos_total_changed`) when the computed total differs',
    }),
  })
  .refine(
    (v) => new Set(v.lines.map((l) => l.variantId)).size === v.lines.length,
    {
      path: ['lines'],
      message: 'A variant may appear only once',
    },
  )
  .meta({ id: 'PosSaleRequest' });
export type PosSaleRequest = z.infer<typeof posSaleRequestSchema>;

export const posSaleSchema = staffOrderSchema
  .extend({ payment: staffPaymentSchema })
  .meta({
    id: 'PosSale',
    description:
      'The sale as the staff order view (channel `pos`, `completed` / `paid`, `contact` null) plus the counter payment',
  });
export type PosSaleDto = z.infer<typeof posSaleSchema>;

export const posProductsQuerySchema = z.object({
  ...paginationQuery,
  q: z.string().trim().min(1).max(100).optional().meta({
    description:
      'Matches the product name or the SKU, case-insensitive; omit to list everything',
  }),
});
export type PosProductsQuery = z.infer<typeof posProductsQuerySchema>;

export const posProductSchema = z
  .object({
    variantId: z.uuid(),
    productName: z.string(),
    label: z.array(z.string()).meta({
      description:
        'Option values of the variant in the order of the product\'s option types ("60 cm"); empty for a product without options',
    }),
    sku: z.string(),
    unitPrice: moneyAmount.meta({ description: 'Selling price of one piece' }),
    kitType: kitTypeSchema,
    availableQty: z.number().int().min(0).meta({
      description:
        'Pieces this store can sell now; a `made_to_order` bouquet: how many its components make',
    }),
  })
  .meta({ id: 'PosProduct' });
export type PosProductDto = z.infer<typeof posProductSchema>;

export const posProductPageSchema = pageSchema(
  posProductSchema,
  'PosProductPage',
);
export type PosProductPageDto = z.infer<typeof posProductPageSchema>;
