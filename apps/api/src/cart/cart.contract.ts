import { z } from 'zod';
import {
  latitudeSchema,
  longitudeSchema,
  shippingOptionSchema,
} from '../fulfillment/fulfillment.contract.js';
import { moneyAmount } from '../openapi/money.contract.js';
import { MAX_CART_QTY } from './cart.schema.js';

/** Header that carries the cart token; never put the token in a URL. */
export const CART_TOKEN_HEADER = 'x-cart-token';

/** 32 random bytes, base64url without padding. */
export const cartTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const variantIdParamSchema = z.uuid();

export const createCartRequestSchema = z
  .object({
    locationId: z.uuid().optional().meta({
      description: 'The store to buy from; 404 when it is not an active store',
    }),
  })
  .meta({ id: 'CreateCartRequest' });
export type CreateCartRequest = z.infer<typeof createCartRequestSchema>;

export const setCartLocationRequestSchema = z
  .object({ locationId: z.uuid() })
  .meta({ id: 'SetCartLocationRequest' });
export type SetCartLocationRequest = z.infer<
  typeof setCartLocationRequestSchema
>;

export const setCartItemRequestSchema = z
  .object({
    qty: z
      .number()
      .int()
      .min(1)
      .max(MAX_CART_QTY)
      .meta({
        description: `Quantity of the line, 1–${MAX_CART_QTY}; replaces the current one`,
      }),
  })
  .meta({ id: 'SetCartItemRequest' });
export type SetCartItemRequest = z.infer<typeof setCartItemRequestSchema>;

export const cartItemIssueSchema = z
  .enum(['not_available', 'unpriced', 'insufficient_stock'])
  .meta({
    id: 'CartItemIssue',
    description:
      '`not_available`: no longer sold (out of the totals); `unpriced`: has no price (out of the totals); `insufficient_stock`: the store has fewer than `qty` (in the totals)',
  });

export const cartIssueSchema = z
  .enum(['empty', 'location_required', 'location_unavailable'])
  .meta({
    id: 'CartIssue',
    description:
      '`empty`: no lines; `location_required`: no store chosen; `location_unavailable`: the chosen store is no longer active',
  });

export const cartItemSchema = z
  .object({
    variantId: z.uuid(),
    productId: z.uuid(),
    productName: z.string(),
    sku: z.string(),
    qty: z.number().int().min(1),
    unitPrice: moneyAmount.nullable().meta({
      description: 'Current price per piece; null when out of the totals',
    }),
    amount: moneyAmount.nullable().meta({ description: 'unitPrice × qty' }),
    total: moneyAmount
      .nullable()
      .meta({ description: 'amount with line adjustments applied' }),
    availableQty: z.number().int().min(0).nullable().meta({
      description: 'Pieces the chosen store can sell now; null without one',
    }),
    issues: z.array(cartItemIssueSchema),
  })
  .meta({ id: 'CartItem' });

export const cartSchema = z
  .object({
    locationId: z.uuid().nullable(),
    expiresAt: z.iso.datetime().meta({
      description: 'The cart is deleted after this unless changed before',
    }),
    items: z
      .array(cartItemSchema)
      .meta({ description: 'In the order they were first added' }),
    itemTotal: moneyAmount,
    adjustmentTotal: moneyAmount,
    promoTotal: moneyAmount,
    shipmentTotal: moneyAmount,
    total: moneyAmount,
    issues: z.array(cartIssueSchema),
    checkoutReady: z
      .boolean()
      .meta({ description: 'No issue on the cart or on any line' }),
  })
  .meta({
    id: 'Cart',
    description: 'Prices and availability are read live on every request',
  });
export type CartDto = z.infer<typeof cartSchema>;

export const createdCartSchema = z
  .object({
    token: cartTokenSchema.meta({
      description:
        'Secret of the cart, returned only here; send it in the `X-Cart-Token` header',
    }),
    cart: cartSchema,
  })
  .meta({ id: 'CreatedCart' });
export type CreatedCartDto = z.infer<typeof createdCartSchema>;

/** A coordinate in a query string: a plain decimal number. */
const coordinateQuery = (range: z.ZodNumber) =>
  z
    .string()
    .trim()
    .regex(/^-?\d{1,3}(\.\d{1,20})?$/, 'Decimal degrees')
    .transform(Number)
    .pipe(range)
    .optional();

export const latitudeQuerySchema = coordinateQuery(latitudeSchema);
export const longitudeQuerySchema = coordinateQuery(longitudeSchema);

export const cartShippingOptionsSchema = z
  .object({ options: z.array(shippingOptionSchema) })
  .meta({ id: 'CartShippingOptions' });
export type CartShippingOptionsDto = z.infer<typeof cartShippingOptionsSchema>;
