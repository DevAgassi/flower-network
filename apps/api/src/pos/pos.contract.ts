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

// --- Cash shifts (POS-02) ---

export const MAX_CASH_REASON = 200;
export const MAX_CLOSE_NOTE = 500;

export const shiftIdSchema = z.uuid();

export const cashShiftStateSchema = z.enum(['open', 'closed']).meta({
  id: 'CashShiftState',
  description: '`open` until the shift is closed',
});

export const cashOperationKindSchema = z
  .enum(['payment', 'cash_in', 'cash_out'])
  .meta({
    id: 'CashOperationKind',
    description:
      '`payment`: a counter payment; `cash_in` / `cash_out`: cash put into or taken out of the drawer',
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
    cashIn: moneyAmount,
    cashOut: moneyAmount,
    expectedCash: moneyAmount.meta({
      description:
        'Opening cash + cash payments + cash in - cash out: live while open, the stored value once closed',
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
    reason: z.string().nullable(),
    orderId: z.uuid().nullable(),
    orderNumber: z.string().nullable().meta({
      description: 'Number of the sold order; payments only',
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
