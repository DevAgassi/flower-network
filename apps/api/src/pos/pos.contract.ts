import { z } from 'zod';
import { loginRequestSchema } from '../identity/identity.contract.js';
import { DISCOUNT_REASONS } from '../pricing/manual-adjustments.js';
import { PROMOTION_REASONS } from '../pricing/promotion-engine.js';
import { kitTypeSchema } from '../catalog/catalog.contract.js';
import { moneyAmount, moneyInput } from '../openapi/money.contract.js';
import { shipmentMethodSchema } from '../fulfillment/fulfillment.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import {
  orderNumberSchema,
  orderPaymentMethodSchema,
  orderPaymentStateSchema,
  staffOrderSchema,
} from '../orders/orders.contract.js';
import {
  IDEMPOTENCY_KEY_HEADER,
  idempotencyKeySchema,
} from '../openapi/idempotency-key.js';
import { staffPaymentSchema } from '../payments/payments.contract.js';

// The header and its schema are shared with refunds (PAY-03); kept exported here.
export { IDEMPOTENCY_KEY_HEADER, idempotencyKeySchema };
export const posLocationIdSchema = z.uuid();

/** Tickets: at most 100 lines and bouquets together (POS-01, POS-04). */
export const MAX_POS_LINES = 100;
/** Pieces of one line. */
export const MAX_POS_QTY = 1000;
/** Custom bouquets of one ticket (POS-04). */
export const MAX_POS_BOUQUETS = 20;
/** Bouquets of one bouquet line. */
export const MAX_BOUQUET_QTY = 100;
/** Length of the bouquet name. */
export const MAX_BOUQUET_NAME = 100;
/** Components of one bouquet. */
export const MAX_BOUQUET_COMPONENTS = 50;
/** Pieces of one component per bouquet. */
export const MAX_COMPONENT_QTY = 1000;

export const posPaymentMethodSchema = z.enum(['pos_cash', 'pos_card']).meta({
  id: 'PosPaymentMethod',
  description:
    "`pos_cash`: cash at the counter; `pos_card`: the shop's bank terminal",
});

/** Length of a typed promo code; an unknown one is reported, not a `400`. */
export const MAX_COUPON_INPUT = 64;
/** Length of the cashier's note to a discount. */
export const MAX_DISCOUNT_NOTE = 200;

export const posDiscountSchema = z
  .object({
    percent: z.number().int().min(1).max(100).optional().meta({
      description: 'Whole percent; give either `percent` or `amount`',
    }),
    amount: moneyInput
      .refine((v) => v > 0n, 'Amount must be positive')
      .optional()
      .meta({
        description:
          'Minor units off the whole line or ticket, not per piece; more than its price takes it to 0',
      }),
    reason: z.enum(DISCOUNT_REASONS),
    note: z
      .string()
      .trim()
      .min(1)
      .max(MAX_DISCOUNT_NOTE)
      .optional()
      .meta({
        description: `Required for the reason \`other\`, up to ${MAX_DISCOUNT_NOTE} characters`,
      }),
  })
  .refine((d) => (d.percent === undefined) !== (d.amount === undefined), {
    path: ['percent'],
    message: 'Give either percent or amount',
  })
  .refine((d) => d.reason !== 'other' || d.note !== undefined, {
    path: ['note'],
    message: 'The reason "other" needs a note',
  })
  .meta({
    id: 'PosDiscount',
    description: 'A discount given by a person at the counter (POS-06)',
  });

export const posBouquetSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_BOUQUET_NAME).meta({
      description: 'The name on the receipt, given by the florist',
    }),
    qty: z.number().int().min(1).max(MAX_BOUQUET_QTY),
    components: z
      .array(
        z.object({
          variantId: z.uuid(),
          qty: z.number().int().min(1).max(MAX_COMPONENT_QTY).meta({
            description: 'Pieces per one bouquet',
          }),
        }),
      )
      .min(1)
      .max(MAX_BOUQUET_COMPONENTS)
      .meta({
        description:
          'What the bouquet is made of; no variant twice; only variants that are not kits',
      }),
    fee: moneyInput
      .refine((v) => v > 0n, 'Amount must be positive')
      .optional()
      .meta({
        description:
          "The florist's work on one bouquet, minor units (POS-06): a charge on the line, the unit price stays the sum of the components",
      }),
    discount: posDiscountSchema.optional(),
  })
  .refine(
    (b) =>
      new Set(b.components.map((c) => c.variantId)).size ===
      b.components.length,
    { path: ['components'], message: 'A variant may appear only once' },
  )
  .meta({ id: 'PosBouquet' });

/** What is on the ticket, the same for its quote and its sale. */
const ticketFields = {
  locationId: z.uuid().meta({
    description:
      'The store the sale is made at; an active store, not a warehouse',
  }),
  lines: z
    .array(
      z.object({
        variantId: z.uuid(),
        qty: z.number().int().min(1).max(MAX_POS_QTY),
        discount: posDiscountSchema.optional(),
      }),
    )
    .max(MAX_POS_LINES)
    .default([])
    .meta({
      description:
        'Catalog lines of the ticket; no variant twice. The ticket needs at least one line or bouquet',
    }),
  bouquets: z.array(posBouquetSchema).max(MAX_POS_BOUQUETS).default([]).meta({
    description:
      'Custom bouquets built at the counter (POS-04); lines + bouquets are at most 100. A variant may be in a line and in a bouquet',
  }),
  discount: posDiscountSchema.optional().meta({
    description:
      'Off the whole ticket, after the discounts of the lines (POS-06)',
  }),
  couponCode: z.string().trim().min(1).max(MAX_COUPON_INPUT).optional().meta({
    description:
      'A promo code (PRI-02), case does not matter; not together with a discount on a line or the ticket. It never discounts a florist fee',
    example: 'SPRING10',
  }),
};

interface TicketBody {
  lines: { variantId: string; discount?: unknown }[];
  bouquets: { discount?: unknown }[];
  discount?: unknown;
  couponCode?: string;
}

function checkTicket(v: TicketBody, ctx: z.RefinementCtx): void {
  const issue = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message });
  if (new Set(v.lines.map((l) => l.variantId)).size !== v.lines.length) {
    issue('lines', 'A variant may appear only once');
  }
  const count = v.lines.length + v.bouquets.length;
  if (count < 1)
    issue('lines', 'The ticket needs at least one line or bouquet');
  if (count > MAX_POS_LINES) {
    issue('lines', `Lines and bouquets together: at most ${MAX_POS_LINES}`);
  }
  if (
    v.couponCode !== undefined &&
    (v.discount || [...v.lines, ...v.bouquets].some((l) => l.discount))
  ) {
    issue('couponCode', 'A promo code does not go with a manual discount');
  }
}

export const posSaleRequestSchema = z
  .object({
    ...ticketFields,
    paymentMethod: posPaymentMethodSchema,
    expectedTotal: moneyInput.meta({
      description:
        'The total the cashier showed the customer, minor units; the sale is refused (`pos_total_changed`) when the computed total differs',
    }),
    expectedCashDue: moneyInput.optional().meta({
      description:
        "The cash due the cashier showed: the total rounded to the open shift's cash rounding step (equal to the total without a step), minor units. Required for `pos_cash`, forbidden for `pos_card`; a different cash due is refused (`pos_total_changed`)",
    }),
    approvalId: z.uuid().optional().meta({
      description:
        'The approval of a manager (`POST /pos/discount-approvals`); needed when the quote says `approvalRequired`, otherwise ignored and not used up',
    }),
  })
  .superRefine((v, ctx) => {
    const cash = v.paymentMethod === 'pos_cash';
    if (cash && v.expectedCashDue === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['expectedCashDue'],
        message: 'expectedCashDue is required for a cash sale',
      });
    }
    if (!cash && v.expectedCashDue !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['expectedCashDue'],
        message: 'expectedCashDue is only for a cash sale',
      });
    }
  })
  .superRefine(checkTicket)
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

export const posQuoteRequestSchema = z
  .object(ticketFields)
  .superRefine(checkTicket)
  .meta({
    id: 'PosQuoteRequest',
    description: 'The ticket as the sale will send it, without the payment',
  });
export type PosQuoteRequest = z.infer<typeof posQuoteRequestSchema>;

const posQuoteLineSchema = z
  .object({
    unitPrice: moneyAmount.meta({
      description: 'One piece; of a bouquet, the sum of its components',
    }),
    amount: moneyAmount.meta({ description: '`unitPrice` × quantity' }),
    adjustmentTotal: moneyAmount.meta({
      description: 'The florist fee and the discounts of this line, signed',
    }),
    total: moneyAmount,
  })
  .meta({ id: 'PosQuoteLine' });

export const posCouponReasonSchema = z
  .enum([...PROMOTION_REASONS, 'no_discount'])
  .meta({
    id: 'PosCouponReason',
    description:
      'Why a code gives nothing at the counter: a `PromotionReason`, or `no_discount` (it applies but takes nothing off the goods, e.g. free delivery)',
  });

export const posQuoteSchema = z
  .object({
    lines: z.array(posQuoteLineSchema).meta({
      description: 'In the order of the `lines` of the request',
    }),
    bouquets: z.array(posQuoteLineSchema).meta({
      description: 'In the order of the `bouquets` of the request',
    }),
    itemTotal: moneyAmount.meta({ description: 'Goods at catalog prices' }),
    feeTotal: moneyAmount.meta({ description: 'Florist fees' }),
    discountTotal: moneyAmount.meta({
      description: 'What the manual discounts take off, not negative',
    }),
    promoTotal: moneyAmount.meta({
      description: 'What the promo code takes off, not negative',
    }),
    total: moneyAmount.meta({
      description:
        'What the customer pays: send it as `expectedTotal`. A ticket of 0 cannot be sold (`pos_total_zero`)',
    }),
    coupon: z
      .object({
        code: z.string(),
        reason: posCouponReasonSchema.nullable().meta({
          description:
            'Null when the code gives a discount; otherwise the sale would be refused',
        }),
      })
      .nullable(),
    discountPercent: z.number().int().meta({
      description:
        'The share of the ticket the manual discounts take off, whole percent, rounded up',
    }),
    limitPercent: z.number().int().meta({
      description: 'The share staff may take off without a manager',
    }),
    approvalRequired: z.boolean().meta({
      description:
        'The sale needs an `approvalId` for at least `discountPercent`',
    }),
  })
  .meta({ id: 'PosQuote' });
export type PosQuoteDto = z.infer<typeof posQuoteSchema>;

export const discountApprovalRequestSchema = z
  .object({
    locationId: z.uuid(),
    email: loginRequestSchema.shape.email,
    password: loginRequestSchema.shape.password,
    percent: z.number().int().min(1).max(100).meta({
      description:
        'The largest share of the ticket the sale may take off: `discountPercent` of the quote',
    }),
  })
  .meta({
    id: 'DiscountApprovalRequest',
    description:
      "The manager's own email and password, typed on the cashier's screen",
  });
export type DiscountApprovalRequest = z.infer<
  typeof discountApprovalRequestSchema
>;

export const discountApprovalSchema = z
  .object({
    id: z.uuid().meta({ description: 'Send it as `approvalId` of the sale' }),
    approvedBy: z.string().meta({ description: 'Name of the manager' }),
    maxPercent: z.number().int(),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: 'DiscountApproval' });
export type DiscountApprovalDto = z.infer<typeof discountApprovalSchema>;

export const posProductsQuerySchema = z.object({
  ...paginationQuery,
  kitType: kitTypeSchema.optional().meta({
    description:
      'Only variants of this kit type; the bouquet builder asks for `none`',
  }),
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

// --- Cash shifts (POS-02) ---

export const MAX_CASH_REASON = 200;
export const MAX_CLOSE_NOTE = 500;

export const shiftIdSchema = z.uuid();

export const cashShiftStateSchema = z.enum(['open', 'closed']).meta({
  id: 'CashShiftState',
  description: '`open` until the shift is closed',
});

export const cashOperationKindSchema = z
  .enum(['payment', 'cash_in', 'cash_out', 'refund'])
  .meta({
    id: 'CashOperationKind',
    description:
      '`payment`: a counter payment; `refund`: money given back for a counter payment (a cash refund leaves the drawer, a card refund goes through the terminal); `cash_in` / `cash_out`: cash put into or taken out of the drawer',
  });

export const cashOperationMethodSchema = z.enum(['cash', 'card']).meta({
  id: 'CashOperationMethod',
  description: '`cash` goes through the drawer, `card` through the terminal',
});

export const openShiftRequestSchema = z
  .object({
    openingCash: moneyInput.meta({
      description: 'The cash counted in the drawer at the start, minor units',
    }),
  })
  .meta({ id: 'OpenShiftRequest' });
export type OpenShiftRequest = z.infer<typeof openShiftRequestSchema>;

export const closeShiftRequestSchema = z
  .object({
    countedCash: moneyInput.meta({
      description: 'The cash counted in the drawer at the end, minor units',
    }),
    note: z
      .string()
      .trim()
      .min(1)
      .max(MAX_CLOSE_NOTE)
      .optional()
      .meta({
        description: `Why the count differs, up to ${MAX_CLOSE_NOTE} characters`,
      }),
  })
  .meta({ id: 'CloseShiftRequest' });
export type CloseShiftRequest = z.infer<typeof closeShiftRequestSchema>;

export const cashOperationRequestSchema = z
  .object({
    kind: z.enum(['cash_in', 'cash_out']),
    amount: moneyInput
      .refine((v) => v > 0n, 'Amount must be positive')
      .meta({ description: 'Positive amount in minor units' }),
    reason: z
      .string()
      .trim()
      .min(1)
      .max(MAX_CASH_REASON)
      .meta({
        description: `Why the cash moved (change, collection, expense), 1–${MAX_CASH_REASON} characters`,
      }),
  })
  .meta({ id: 'CashOperationRequest' });
export type CashOperationRequest = z.infer<typeof cashOperationRequestSchema>;

export const listShiftsQuerySchema = z.object({
  ...paginationQuery,
  locationId: z.uuid().optional().meta({
    description:
      'Only shifts of this store; omit for every store the user may access',
  }),
  state: cashShiftStateSchema.optional().meta({
    description: 'Only open or only closed shifts',
  }),
});
export type ListShiftsQuery = z.infer<typeof listShiftsQuerySchema>;

export const listOperationsQuerySchema = z.object({ ...paginationQuery });
export type ListOperationsQuery = z.infer<typeof listOperationsQuerySchema>;

const staffRefSchema = z
  .object({ id: z.uuid(), name: z.string() })
  .meta({ id: 'ShiftStaffRef' });

const countAmountSchema = z
  .object({ count: z.number().int().min(0), amount: moneyAmount })
  .meta({ id: 'ShiftPaymentTotal' });

export const cashShiftSummarySchema = z
  .object({
    cashPayments: countAmountSchema,
    cardPayments: countAmountSchema,
    // Refunds of counter payments: cash leaves the drawer, card goes through the terminal.
    cashRefunds: countAmountSchema,
    cardRefunds: countAmountSchema,
    cashIn: moneyAmount,
    cashOut: moneyAmount,
    cashPaymentsRounding: moneyAmount.meta({
      description:
        'Sum of the signed cash rounding of the cash payments, minor units',
    }),
    cashRefundsRounding: moneyAmount.meta({
      description:
        'Sum of the signed cash rounding of the cash refunds, minor units',
    }),
    expectedCash: moneyAmount.meta({
      description:
        'Opening cash + cash payments + their rounding + cash in - cash out - cash refunds - their rounding: live while open, the stored value once closed',
    }),
    difference: moneyAmount.nullable().meta({
      description: 'Counted - expected (negative: a shortage); null while open',
    }),
  })
  .meta({ id: 'CashShiftSummary' });

export const cashShiftSchema = z
  .object({
    id: z.uuid(),
    locationId: z.uuid(),
    state: cashShiftStateSchema,
    openedAt: z.iso.datetime(),
    openedBy: staffRefSchema,
    openingCash: moneyAmount,
    cashRoundingStep: z.number().int().nullable().meta({
      description:
        'Cash rounding step in minor units copied from the settings when the shift opened; null = cash is not rounded in this shift',
    }),
    closedAt: z.iso.datetime().nullable(),
    closedBy: staffRefSchema.nullable(),
    countedCash: moneyAmount.nullable(),
    closeNote: z.string().nullable(),
    summary: cashShiftSummarySchema,
  })
  .meta({ id: 'CashShift' });
export type CashShiftDto = z.infer<typeof cashShiftSchema>;

export const currentShiftSchema = z
  .object({
    current: cashShiftSchema.nullable(),
    lastClosed: z
      .object({ closedAt: z.iso.datetime(), countedCash: moneyAmount })
      .nullable()
      .meta({
        description:
          'The last closed shift of the store: pre-fills the next opening cash',
      }),
  })
  .meta({ id: 'CurrentShift' });
export type CurrentShiftDto = z.infer<typeof currentShiftSchema>;

export const cashShiftPageSchema = pageSchema(cashShiftSchema, 'CashShiftPage');
export type CashShiftPageDto = z.infer<typeof cashShiftPageSchema>;

export const cashOperationSchema = z
  .object({
    id: z.uuid(),
    shiftId: z.uuid(),
    kind: cashOperationKindSchema,
    method: cashOperationMethodSchema,
    amount: moneyAmount,
    cashRounding: moneyAmount.meta({
      description:
        'Signed cash rounding of a cash payment or refund, minor units: the drawer moved amount + cashRounding. 0 otherwise',
    }),
    reason: z.string().nullable(),
    orderId: z.uuid().nullable(),
    orderNumber: z.string().nullable().meta({
      description: 'Number of the order; payments and refunds only',
    }),
    refundId: z.uuid().nullable().meta({
      description: 'The refund behind a `refund` operation; null otherwise',
    }),
    user: staffRefSchema,
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'CashOperation' });
export type CashOperationDto = z.infer<typeof cashOperationSchema>;

export const cashOperationPageSchema = pageSchema(
  cashOperationSchema,
  'CashOperationPage',
);
export type CashOperationPageDto = z.infer<typeof cashOperationPageSchema>;

// --- Pickup handover (POS-05) ---

export const posPickupsQuerySchema = z.object({
  ...paginationQuery,
  q: z.string().trim().min(1).max(100).optional().meta({
    description:
      'Matches the order number (prefix), the contact or recipient name (contains) and, for a term written like a phone (digits, spaces, signs) with 3 or more digits, the digits of the contact or recipient phone (contains); case-insensitive; omit to list everything',
  }),
});
export type PosPickupsQuery = z.infer<typeof posPickupsQuerySchema>;

export const posPickupSchema = z
  .object({
    number: orderNumberSchema,
    contactName: z.string().nullable(),
    contactPhone: z.string().nullable(),
    recipientName: z.string().nullable().meta({
      description: 'Who receives the order; null without a recipient',
    }),
    recipientPhone: z.string().nullable(),
    isAnonymous: z.boolean().meta({
      description: 'The recipient is not told who sent the order',
    }),
    paymentMethod: orderPaymentMethodSchema.meta({
      description:
        '`in_store`: paid at the counter on handover; `online`: paid before',
    }),
    paymentState: orderPaymentStateSchema,
    total: moneyAmount,
    outstanding: moneyAmount.meta({
      description:
        'Still owed, `total - paymentTotal`; `0` for an order paid online',
    }),
    itemCount: z.number().int().min(0).meta({
      description: 'Number of order lines (not pieces)',
    }),
    pickupExpiresAt: z.iso.datetime().nullable(),
    placedAt: z.iso.datetime(),
  })
  .meta({ id: 'PosPickup' });
export type PosPickupDto = z.infer<typeof posPickupSchema>;

export const posPickupPageSchema = pageSchema(posPickupSchema, 'PosPickupPage');
export type PosPickupPageDto = z.infer<typeof posPickupPageSchema>;

export const pickupNumberSchema = orderNumberSchema;

// --- Order queue and feed (POS-03) ---

export const posQueueStateSchema = z
  .enum(['confirmed', 'assembling', 'in_delivery'])
  .meta({
    id: 'PosQueueState',
    description:
      'Order states the counter queue shows: `confirmed` (new), `assembling`, `in_delivery` (with the courier)',
  });

export const posQueueQuerySchema = z.object({
  ...paginationQuery,
  state: posQueueStateSchema.optional().meta({
    description: 'Only orders in this state; omit for all three',
  }),
});
export type PosQueueQuery = z.infer<typeof posQueueQuerySchema>;

export const posQueueOrderSchema = z
  .object({
    number: orderNumberSchema,
    state: posQueueStateSchema,
    shipmentMethod: shipmentMethodSchema,
    slotStart: z.iso.datetime().nullable().meta({
      description: 'Courier delivery window start; null without a slot',
    }),
    slotEnd: z.iso.datetime().nullable(),
    paymentMethod: orderPaymentMethodSchema,
    paymentState: orderPaymentStateSchema,
    contactName: z.string().nullable(),
    recipientName: z.string().nullable().meta({
      description: 'Who receives the order; null without a recipient',
    }),
    isAnonymous: z.boolean().meta({
      description: 'The recipient is not told who sent the order',
    }),
    itemCount: z.number().int().min(0).meta({
      description: 'Number of order lines (not pieces)',
    }),
    placedAt: z.iso.datetime(),
  })
  .meta({ id: 'PosQueueOrder' });
export type PosQueueOrderDto = z.infer<typeof posQueueOrderSchema>;

export const posQueuePageSchema = pageSchema(
  posQueueOrderSchema,
  'PosQueuePage',
);
export type PosQueuePageDto = z.infer<typeof posQueuePageSchema>;

/** Data of an `order` event of the feed. */
export const posFeedEventSchema = z
  .object({
    number: orderNumberSchema,
    event: z.string().meta({ description: 'The order event that fired' }),
    previousState: z.string(),
    state: z.string(),
    shipmentMethod: shipmentMethodSchema.nullable(),
    occurredAt: z.iso.datetime(),
  })
  .meta({ id: 'PosFeedEvent' });
export type PosFeedEventDto = z.infer<typeof posFeedEventSchema>;

export const posHandoverRequestSchema = z
  .object({
    payment: z
      .object({
        method: posPaymentMethodSchema,
        amount: moneyInput
          .refine((v) => v > 0n, 'Amount must be positive')
          .meta({
            description:
              'The outstanding amount the cashier showed, minor units; a different outstanding amount is refused (`pos_total_changed`)',
          }),
        cashDue: moneyInput.optional().meta({
          description:
            "The cash due the cashier showed: the outstanding amount rounded to the open shift's cash rounding step, minor units. Required for `pos_cash`, forbidden for `pos_card`; a different cash due is refused (`pos_total_changed`)",
        }),
      })
      .superRefine((v, ctx) => {
        const cash = v.method === 'pos_cash';
        if (cash && v.cashDue === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['cashDue'],
            message: 'cashDue is required for a cash payment',
          });
        }
        if (!cash && v.cashDue !== undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['cashDue'],
            message: 'cashDue is only for a cash payment',
          });
        }
      })
      .optional()
      .meta({
        description:
          'Required for an unpaid order (the whole outstanding amount), forbidden for an order paid online',
      }),
  })
  .meta({ id: 'PosHandoverRequest' });
export type PosHandoverRequest = z.infer<typeof posHandoverRequestSchema>;

export const posHandoverSchema = z
  .object({
    order: staffOrderSchema,
    payment: staffPaymentSchema.nullable().meta({
      description: 'The counter payment taken; null when it was paid online',
    }),
  })
  .meta({ id: 'PosHandover' });
export type PosHandoverDto = z.infer<typeof posHandoverSchema>;
