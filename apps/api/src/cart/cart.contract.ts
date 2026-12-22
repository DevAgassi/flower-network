import { z } from 'zod';
import {
  latitudeSchema,
  longitudeSchema,
  shippingOptionSchema,
} from '../fulfillment/fulfillment.contract.js';
import { moneyAmount } from '../openapi/money.contract.js';
import {
  COUPON_NOT_APPLICABLE,
  promotionReasonSchema,
} from '../pricing/promotions.contract.js';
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

export const setCartCouponRequestSchema = z
  .object({
    // Any text: a code that cannot exist is answered like an unknown one
    // (`409` reason `not_found`), not with a format error.
    code: z.string().trim().min(1).max(64).meta({
      description: 'The code as the customer typed it; case does not matter',
      example: 'SPRING10',
    }),
  })
  .meta({ id: 'SetCartCouponRequest' });
export type SetCartCouponRequest = z.infer<typeof setCartCouponRequestSchema>;

/** Body of the `409` of `PUT /cart/coupon`. */
export const couponNotApplicableSchema = z
  .object({
    statusCode: z.literal(409),
    error: z.string(),
    code: z.literal(COUPON_NOT_APPLICABLE),
    reason: promotionReasonSchema,
    message: z.string(),
  })
  .meta({ id: 'CouponNotApplicableError' });

export const cartItemIssueSchema = z
  .enum(['not_available', 'unpriced', 'insufficient_stock'])
  .meta({
    id: 'CartItemIssue',
    description:
      '`not_available`: no longer sold (out of the totals); `unpriced`: has no price (out of the totals); `insufficient_stock`: the store has fewer than `qty` (in the totals)',
  });

export const cartIssueSchema = z
  .enum([
    'empty',
    'location_required',
    'location_unavailable',
    'coupon_not_applicable',
  ])
  .meta({
    id: 'CartIssue',
    description:
      '`empty`: no lines; `location_required`: no store chosen; `location_unavailable`: the chosen store is no longer active; `coupon_not_applicable`: the coupon code on the cart no longer applies (see `coupon.reason`)',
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

export const cartCouponSchema = z
  .object({
    code: z.string().meta({ description: 'Normalized coupon code' }),
    status: z.enum(['applied', 'not_applicable']),
    reason: promotionReasonSchema.nullable().meta({
      description: 'Why the code does not apply; null when applied',
    }),
    freeShipping: z.boolean().meta({
      description:
        'The promotion takes the delivery cost; taken off once the delivery is chosen at checkout',
    }),
  })
  .meta({ id: 'CartCoupon' });

export const cartAdjustmentSchema = z
  .object({
    label: z.string().meta({ description: 'The coupon code' }),
    amount: moneyAmount.meta({ description: 'Applied amount, negative' }),
    target: z.enum(['line', 'order']),
    variantId: z.uuid().nullable().meta({
      description: 'The line the discount is on; null for the order',
    }),
  })
  .meta({ id: 'CartAdjustment' });

/** `code` of the `409` of `POST /orders` when `revision` is not the cart's. */
export const CART_CHANGED = 'CART_CHANGED';

/** `CartView.revision`: 22 base64url characters. */
export const cartRevisionSchema = z.string().regex(/^[A-Za-z0-9_-]{22}$/);

export const cartSchema = z
  .object({
    id: z.uuid().meta({
      description:
        'Not a credential; send it as `cart.id` when placing the order',
    }),
    revision: cartRevisionSchema.meta({
      description:
        'Fingerprint of the store, lines, prices and discounts; send it as `cart.revision` when placing the order, so a cart changed meanwhile is not ordered unseen',
    }),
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
    adjustments: z.array(cartAdjustmentSchema).meta({
      description: 'Promotion discounts applied to lines and to the order',
    }),
    coupon: cartCouponSchema.nullable(),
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
    token: cartTokenSchema.nullable().meta({
      description:
        'Secret of a guest cart, returned only here; send it in the `X-Cart-Token` header. Null for the cart of a signed-in customer: `X-Customer-Token` reaches it',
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
