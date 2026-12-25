import { z } from 'zod';
import { cartRevisionSchema } from '../cart/cart.contract.js';
import { emailSchema, phoneSchema } from '../openapi/contact.contract.js';
import { moneyAmount } from '../openapi/money.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import {
  latitudeSchema,
  longitudeSchema,
  shipmentMethodSchema,
} from '../fulfillment/fulfillment.contract.js';
import type { OrderEvent } from './order-state-machine.js';
import { stateChangeEntity } from '../state-changes/state-changes.schema.js';
import {
  adjustmentSource,
  orderChannel,
  orderItemKind,
  orderPaymentMethod,
  orderPaymentState,
  orderShipmentState,
  orderState,
} from './orders.schema.js';
import { MANUAL_ADJUSTMENT_REASONS } from '../pricing/manual-adjustments.js';

/** Header that carries the order token; never put the token in an API URL. */
export const ORDER_TOKEN_HEADER = 'x-order-token';

/** 32 random bytes, base64url without padding. */
export const orderTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** `R` + 9 digits. */
export const orderNumberSchema = z
  .string()
  .regex(/^R[0-9]{9}$/)
  .meta({ example: 'R123456789' });

const orderStateSchema = z.enum(orderState.enumValues).meta({
  id: 'OrderState',
  description: 'Fulfilment state; a new order is `placed`',
});
export const orderPaymentStateSchema = z
  .enum(orderPaymentState.enumValues)
  .meta({
    id: 'OrderPaymentState',
    description: 'Payment state; a new order is `pending`',
  });
export const orderPaymentMethodSchema = z
  .enum(orderPaymentMethod.enumValues)
  .meta({
    id: 'OrderPaymentMethod',
    description:
      '`online`: paid through the payment provider before the shop starts work; `in_store`: paid at the store when collecting (pickup only)',
  });
const orderChannelSchema = z
  .enum(orderChannel.enumValues)
  .meta({ id: 'OrderChannel' });

const orderShipmentStateSchema = z.enum(orderShipmentState.enumValues).meta({
  id: 'OrderShipmentState',
  description:
    'Shipment state; a new order is `pending`, a pickup becomes `ready`, a courier delivery `shipped`, both end `delivered` or `cancelled`',
});
const recipientFields = {
  recipient: z
    .object({
      name: z.string().trim().min(1).max(200),
      phone: phoneSchema,
    })
    .optional()
    .meta({
      id: 'ShipmentRecipient',
      description:
        'Who receives the order when it is not the contact; absent means the contact receives it',
    }),
  cardMessage: z.string().trim().min(1).max(500).optional().meta({
    description: 'Text of the greeting card; line breaks allowed',
  }),
  isAnonymous: z.boolean().optional().meta({
    description:
      'Do not tell the recipient who sent the order; only with `recipient`',
  }),
};

const shipmentChoiceSchema = z
  .discriminatedUnion('method', [
    z.object({ method: z.literal('pickup'), ...recipientFields }),
    z.object({
      ...recipientFields,
      method: z.literal('courier'),
      address: z.string().trim().min(1).max(500).meta({
        description: 'Delivery address as the customer wrote it',
      }),
      latitude: latitudeSchema.meta({
        description:
          'Delivery point, WGS 84 degrees; decides the delivery zone and cost',
      }),
      longitude: longitudeSchema.meta({
        description: 'Delivery point, WGS 84 degrees',
      }),
      slotStart: z.iso.datetime({ offset: true }).optional().meta({
        description:
          'Start of the chosen delivery slot, an instant from `GET /cart/delivery-slots`; required when the store has a delivery schedule, refused otherwise',
      }),
    }),
  ])
  .meta({
    id: 'ShipmentChoice',
    description:
      'How the order reaches the customer; the store of the cart assembles it either way',
  });

export const placeOrderRequestSchema = z
  .object({
    cart: z
      .object({
        // Compared with the stored id, which is lowercase.
        id: z.uuid().toLowerCase(),
        revision: cartRevisionSchema,
      })
      .optional()
      .meta({
        id: 'SeenCart',
        description:
          '`id` and `revision` of the cart the customer saw. Required for the cart of an account (`X-Customer-Token` without `X-Cart-Token`), where `id` is the idempotency key. A cart changed since is `409` with `code: CART_CHANGED`',
      }),
    contact: z.object({
      name: z.string().trim().min(1).max(200),
      phone: phoneSchema,
      email: emailSchema.optional(),
    }),
    shipment: shipmentChoiceSchema,
    locale: z.string().max(35).optional().meta({
      description:
        'BCP 47 locale of the storefront page (one of LOCALES), for the customer notifications; default: the network default',
    }),
    paymentMethod: orderPaymentMethodSchema.meta({
      description:
        'How the customer pays; `in_store` only with a pickup (a courier order must be paid online). An `in_store` order is confirmed at once; an `online` one waits for its payment for 15 minutes',
    }),
  })
  .refine(
    (v) => v.paymentMethod !== 'in_store' || v.shipment.method !== 'courier',
    {
      path: ['paymentMethod'],
      message: 'Paying in the store is only for pickup orders',
    },
  )
  .refine((v) => !v.shipment.isAnonymous || v.shipment.recipient, {
    path: ['shipment', 'isAnonymous'],
    message: 'isAnonymous needs a recipient',
  })
  .meta({ id: 'PlaceOrderRequest' });
export type PlaceOrderRequest = z.infer<typeof placeOrderRequestSchema>;

export const orderItemComponentSchema = z
  .object({
    variantId: z.uuid(),
    productName: z.string().meta({ description: 'Snapshot at the sale' }),
    sku: z.string().meta({ description: 'Snapshot at the sale' }),
    qty: z.number().int().min(1).meta({
      description: 'Pieces per one bouquet of the line',
    }),
    unitPrice: moneyAmount.meta({
      description: 'Price per piece at the sale',
    }),
  })
  .meta({ id: 'OrderItemComponent' });

export const orderItemSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(orderItemKind.enumValues).meta({
      description:
        '`variant`: a catalog variant; `custom_bouquet`: a bouquet built at the counter (POS-04)',
    }),
    variantId: z.uuid().nullable().meta({
      description: 'Null for a `custom_bouquet` line',
    }),
    productName: z.string().meta({
      description:
        'Snapshot at placement; never follows the catalog. The bouquet name for a `custom_bouquet` line',
    }),
    sku: z.string().nullable().meta({
      description: 'Snapshot at placement; null for a `custom_bouquet` line',
    }),
    qty: z.number().int().min(1),
    unitPrice: moneyAmount.meta({
      description: 'Price per piece at placement',
    }),
    amount: moneyAmount.meta({ description: 'unitPrice × qty' }),
    adjustmentTotal: moneyAmount.meta({
      description: 'Applied adjustments on this line',
    }),
    total: moneyAmount.meta({ description: 'amount + adjustmentTotal' }),
    components: z.array(orderItemComponentSchema).meta({
      description:
        'What a `custom_bouquet` line is made of; empty for a `variant` line',
    }),
  })
  .meta({ id: 'OrderItem' });

export const orderAdjustmentSchema = z
  .object({
    orderItemId: z.uuid().nullable().meta({
      description: 'The line it applies to; null for the whole order',
    }),
    shipmentId: z.uuid().nullable().meta({
      description:
        'The shipment it applies to (the delivery cost); null otherwise',
    }),
    sourceType: z.enum(adjustmentSource.enumValues),
    label: z.string(),
    amount: moneyAmount.meta({
      description:
        'Applied amount: negative is a discount, positive a charge; may be less than asked after clamping',
    }),
  })
  .meta({ id: 'OrderAdjustment' });

export const manualAdjustmentReasonSchema = z
  .enum(MANUAL_ADJUSTMENT_REASONS)
  .meta({
    id: 'ManualAdjustmentReason',
    description:
      'Why a person changed the price at the counter (POS-06); `florist_fee` is a charge for the work on a bouquet, the others are discounts',
  });

const staffOrderAdjustmentSchema = orderAdjustmentSchema
  .extend({
    reason: manualAdjustmentReasonSchema.nullable().meta({
      description: 'Set for a discount or a fee given at the counter',
    }),
    note: z.string().nullable().meta({ description: "The cashier's words" }),
    approvedBy: z.string().nullable().meta({
      description:
        'Name of the manager who allowed a discount above the limit; null within the limit',
    }),
  })
  .meta({ id: 'StaffOrderAdjustment' });

const guestShipmentSchema = z
  .object({
    method: shipmentMethodSchema,
    state: orderShipmentStateSchema,
    cost: moneyAmount.meta({
      description:
        'Delivery cost of the selected rate, frozen at placement; 0 for a pickup',
    }),
    slotStart: z.iso.datetime().nullable().meta({
      description:
        'Start of the booked delivery slot; null for a pickup and for a store without a schedule',
    }),
    slotEnd: z.iso.datetime().nullable().meta({
      description: 'End of the booked delivery slot; null when `slotStart` is',
    }),
  })
  .meta({
    id: 'GuestShipment',
    description: 'How the order reaches the customer; no address',
  });

const staffShipmentSchema = guestShipmentSchema
  .extend({
    address: z.string().nullable().meta({
      description: 'Delivery address; null for a pickup',
    }),
    latitude: z.number().nullable().meta({
      description:
        'Delivery point; null for a pickup and for orders placed before delivery zones',
    }),
    longitude: z.number().nullable(),
    distanceM: z.number().int().nullable().meta({
      description:
        'Straight-line meters from the store to the delivery point at placement',
    }),
    recipient: z
      .object({ name: z.string(), phone: z.string() })
      .nullable()
      .meta({
        description:
          'Who receives the order; null when the contact receives it',
      }),
    cardMessage: z.string().nullable().meta({
      description: 'Text of the greeting card; null without a card',
    }),
    isAnonymous: z.boolean().meta({
      description: 'Do not tell the recipient who sent the order',
    }),
  })
  .meta({ id: 'StaffShipment' });

const orderFields = {
  number: orderNumberSchema,
  state: orderStateSchema,
  paymentState: orderPaymentStateSchema,
  paymentMethod: orderPaymentMethodSchema,
  paymentExpiresAt: z.iso.datetime().nullable().meta({
    description:
      'Deadline of an online order for its payment: unpaid, it is cancelled after it. Null for `in_store` orders and once the order is paid',
  }),
  shipmentState: orderShipmentStateSchema,
  locale: z.string().nullable().meta({
    description: 'Storefront locale the order was placed in; null when unknown',
  }),
  locationId: z
    .uuid()
    .meta({ description: 'The store that fulfils the order' }),
  placedAt: z.iso.datetime(),
  pickupExpiresAt: z.iso.datetime().nullable().meta({
    description:
      'Deadline set when a pickup order becomes ready: it expires if nobody collects it by then. Kept after the order leaves ready_for_pickup; null for courier orders and before mark_ready',
  }),
  adjustments: z.array(orderAdjustmentSchema),
  itemTotal: moneyAmount,
  adjustmentTotal: moneyAmount,
  promoTotal: moneyAmount,
  shipmentTotal: moneyAmount,
  total: moneyAmount,
  paymentTotal: moneyAmount,
  refundTotal: moneyAmount.meta({
    description:
      'What has been paid back (completed refunds); the net paid is `paymentTotal - refundTotal`',
  }),
};

export const guestOrderSchema = z
  .object({
    ...orderFields,
    shipment: guestShipmentSchema,
    items: z.array(orderItemSchema),
  })
  .meta({
    id: 'GuestOrder',
    description:
      'What the holder of the order token sees; no contact data or address',
  });
export type GuestOrderDto = z.infer<typeof guestOrderSchema>;

export const guestOrderStatusSchema = guestOrderSchema
  .extend({
    history: z
      .array(
        z
          .object({ state: orderStateSchema, at: z.iso.datetime() })
          .meta({ id: 'GuestOrderStep' }),
      )
      .meta({
        description:
          'States the order has been in, oldest first, from its placement on',
      }),
  })
  .meta({
    id: 'GuestOrderStatus',
    description:
      'What the status page of an order shows; no contact data, address or staff',
  });
export type GuestOrderStatusDto = z.infer<typeof guestOrderStatusSchema>;

export const placedOrderSchema = z
  .object({
    token: orderTokenSchema.meta({
      description:
        'The guest link to the order; send it in the `X-Order-Token` header',
    }),
    order: guestOrderSchema,
  })
  .meta({ id: 'PlacedOrder' });
export type PlacedOrderDto = z.infer<typeof placedOrderSchema>;

const contactSchema = z
  .object({
    name: z.string(),
    phone: z.string(),
    email: z.string().nullable(),
  })
  .meta({ id: 'OrderContact' });

export const staffOrderItemSchema = orderItemSchema
  .extend({
    unitCost: moneyAmount.nullable().meta({
      description:
        'Cost per piece; null until the sale is posted or without `inventory:costs`',
    }),
    cost: moneyAmount.nullable().meta({
      description:
        'Exact cost of the line; null until the sale is posted or without `inventory:costs`',
    }),
  })
  .meta({ id: 'StaffOrderItem' });

export const staffOrderSchema = z
  .object({
    ...orderFields,
    channel: orderChannelSchema,
    contact: contactSchema.nullable().meta({
      description:
        'The buyer; null for a counter sale (channel `pos`): a walk-in customer is anonymous',
    }),
    customerId: z.uuid().nullable().meta({
      description:
        'The customer account the order was placed from; null for a guest order, a counter sale and after the account was deleted',
    }),
    shipment: staffShipmentSchema,
    items: z.array(staffOrderItemSchema),
    adjustments: z.array(staffOrderAdjustmentSchema),
  })
  .meta({ id: 'StaffOrder' });
export type StaffOrderDto = z.infer<typeof staffOrderSchema>;

export const orderSummarySchema = z
  .object({
    number: orderNumberSchema,
    channel: orderChannelSchema,
    state: orderStateSchema,
    paymentState: orderPaymentStateSchema,
    shipmentState: orderShipmentStateSchema,
    locationId: z.uuid(),
    contactName: z.string().nullable().meta({
      description: 'Name of the buyer; null for a counter sale (channel `pos`)',
    }),
    total: moneyAmount,
    paymentTotal: moneyAmount,
    refundTotal: moneyAmount,
    placedAt: z.iso.datetime(),
  })
  .meta({ id: 'OrderSummary' });
export type OrderSummaryDto = z.infer<typeof orderSummarySchema>;

export const orderPageSchema = pageSchema(orderSummarySchema, 'OrderPage');
export type OrderPageDto = z.infer<typeof orderPageSchema>;

export const customerOrderSchema = z
  .object({
    number: orderNumberSchema,
    token: orderTokenSchema.meta({
      description:
        'The order token: opens the order status page (`X-Order-Token`)',
    }),
    state: orderStateSchema,
    paymentState: orderPaymentStateSchema,
    method: shipmentMethodSchema,
    locationId: z
      .uuid()
      .meta({ description: 'The store that fulfils the order' }),
    total: moneyAmount,
    placedAt: z.iso.datetime(),
  })
  .meta({ id: 'CustomerOrder' });
export type CustomerOrderDto = z.infer<typeof customerOrderSchema>;

export const customerOrderPageSchema = pageSchema(
  customerOrderSchema,
  'CustomerOrderPage',
);
export type CustomerOrderPageDto = z.infer<typeof customerOrderPageSchema>;

export const customerOrdersQuerySchema = z.object({ ...paginationQuery });
export type CustomerOrdersQuery = z.infer<typeof customerOrdersQuerySchema>;

export const listOrdersQuerySchema = z.object({
  ...paginationQuery,
  q: z.string().trim().min(1).max(100).optional().meta({
    description:
      "A part of the order number, the buyer's name or email (case-insensitive) or, for a term of 3 or more digits without letters, of the buyer's phone",
  }),
  locationId: z.uuid().optional(),
  state: orderStateSchema.optional(),
  channel: orderChannelSchema.optional(),
  customerId: z.uuid().optional().meta({
    description:
      'Only orders of this customer account: placed while signed in, and guest orders with its verified email, or without an email and with its verified phone',
  }),
  refundDue: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional()
    .meta({
      description:
        '`true`: only orders that still owe the customer money: cancelled or expired orders not refunded in full, and orders paid for more than they cost',
    }),
});
export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;

/**
 * Events staff send through `/transitions`. `cancel` has its own route (its
 * own permission); `expire_pickup` is the system's.
 */
export const STAFF_ORDER_EVENTS = [
  'confirm',
  'start_assembly',
  'mark_ready',
  'dispatch',
  'complete',
] as const satisfies readonly OrderEvent[];

export const orderTransitionRequestSchema = z
  .object({
    event: z.enum(STAFF_ORDER_EVENTS).meta({
      id: 'StaffOrderEvent',
      description:
        'confirm: placed → confirmed; start_assembly: confirmed → assembling; mark_ready (pickup only): assembling → ready_for_pickup; dispatch (courier only): assembling → in_delivery; complete: ready_for_pickup / in_delivery → completed',
    }),
  })
  .meta({ id: 'OrderTransitionRequest' });
export type OrderTransitionRequest = z.infer<
  typeof orderTransitionRequestSchema
>;

const stateChangeSchema = z
  .object({
    id: z.uuid(),
    entityType: z.enum(stateChangeEntity.enumValues).meta({
      id: 'StateChangeEntity',
      description: 'The entity that changed state',
    }),
    entityId: z.uuid(),
    field: z.enum(['state', 'payment_state']).meta({
      id: 'StateChangeField',
      description:
        'Which state machine of the entity moved; `payment_state` only for `order`',
    }),
    event: z.string().nullable().meta({
      description: 'The machine event; null when the entity was created',
    }),
    previousState: z.string().nullable().meta({
      description: 'Null when the entity was created in `nextState`',
    }),
    nextState: z.string(),
    actor: z
      .object({ id: z.uuid(), name: z.string() })
      .nullable()
      .meta({ description: 'The staff user; null for the system or customer' }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'StateChange' });

export const orderHistorySchema = z
  .object({ items: z.array(stateChangeSchema) })
  .meta({ id: 'OrderHistory' });
export type OrderHistoryDto = z.infer<typeof orderHistorySchema>;
