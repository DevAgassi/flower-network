import { z } from 'zod';
import { moneyAmount } from '../openapi/money.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { orderNumberSchema } from './orders.contract.js';
import {
  orderItemKind,
  returnAuthorizationState,
  returnReason,
} from './orders.schema.js';
import { RETURN_DECISIONS } from './return-plan.js';

export const returnAuthorizationStateSchema = z
  .enum(returnAuthorizationState.enumValues)
  .meta({
    id: 'ReturnAuthorizationState',
    description:
      'authorized: recorded, editable, no stock moved; received: goods are back, stock and costs posted, final; cancelled: dropped before the goods came',
  });

export const returnReasonSchema = z.enum(returnReason.enumValues).meta({
  id: 'ReturnReason',
  description:
    'quality: wilted or poor flowers; damaged: broken in delivery; wrong_item: not what was ordered; delivery_failed: nobody took the courier delivery; changed_mind: the customer does not want it; other: anything else, needs the note',
});

export const returnDecisionSchema = z.enum(RETURN_DECISIONS).meta({
  id: 'ReturnDecision',
  description:
    'restock: back on the shelf at the sale cost; write_off: back, then thrown away (the waste is booked with its cost); not_returned: the customer keeps or discards the goods, no stock moves',
});

export const MAX_RETURN_ITEMS = 200;
export const MAX_RETURN_QTY = 1_000_000;

const note = z.string().trim().min(1).max(2000);

const itemInputSchema = z
  .object({
    orderItemId: z.uuid(),
    qty: z.number().int().min(1).max(MAX_RETURN_QTY),
    decision: returnDecisionSchema,
  })
  .meta({ id: 'ReturnItemInput' });

const items = z
  .array(itemInputSchema)
  .min(1)
  .max(MAX_RETURN_ITEMS)
  .refine(
    (lines) =>
      new Set(lines.map((l) => `${l.orderItemId.toLowerCase()}/${l.decision}`))
        .size === lines.length,
    'The same order line and decision can appear on one item only',
  );

export const createReturnRequestSchema = z
  .object({
    orderNumber: orderNumberSchema,
    reason: returnReasonSchema,
    note: note.optional(),
    items,
  })
  .meta({ id: 'CreateReturnRequest' });

export const updateReturnRequestSchema = z
  .object({
    reason: returnReasonSchema,
    note: note.nullable(),
    items,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({
    id: 'UpdateReturnRequest',
    description: '`items` replaces the whole list of items',
  });

export const returnIdSchema = z.uuid();

const itemSchema = z
  .object({
    id: z.uuid(),
    orderItemId: z.uuid(),
    kind: z.enum(orderItemKind.enumValues),
    productName: z.string(),
    sku: z.string().nullable(),
    qty: z.number().int(),
    decision: returnDecisionSchema,
    cost: moneyAmount.nullable(),
  })
  .meta({ id: 'ReturnItem' });

const returnFields = {
  id: z.uuid(),
  number: z.string().meta({ example: 'RA-42' }),
  state: returnAuthorizationStateSchema,
  orderNumber: orderNumberSchema,
  locationId: z.uuid(),
  reason: returnReasonSchema,
  note: z.string().nullable(),
  totalCost: moneyAmount.nullable(),
  createdBy: z.uuid(),
  receivedBy: z.uuid().nullable(),
  receivedAt: z.iso.datetime().nullable(),
  cancelledAt: z.iso.datetime().nullable(),
  refundValue: moneyAmount.meta({
    description:
      'What the customer paid for the goods of this return, minor units; set when received, `0` before',
  }),
  refunded: moneyAmount.meta({
    description: 'Sum of the pending and completed refunds of this return',
  }),
  refundDue: moneyAmount.meta({
    description:
      'Still to give back: min(refundValue - refunded, what the order still holds); `0` unless received, not waived and the order holds money',
  }),
  refundWaivedAt: z.iso.datetime().nullable(),
  refundWaivedBy: z
    .object({ id: z.uuid(), name: z.string() })
    .meta({
      id: 'ReturnStaffRef',
      description: 'Who closed it without a refund',
    })
    .nullable(),
  refundWaiveNote: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

export const returnAuthorizationSchema = z
  .object({ ...returnFields, items: z.array(itemSchema) })
  .meta({ id: 'ReturnAuthorization' });

export const returnAuthorizationSummarySchema = z
  .object({ ...returnFields, itemCount: z.number().int() })
  .meta({ id: 'ReturnAuthorizationSummary' });

export const returnAuthorizationPageSchema = pageSchema(
  returnAuthorizationSummarySchema,
  'ReturnAuthorizationPage',
);

export const listReturnsQuerySchema = z.object({
  ...paginationQuery,
  state: returnAuthorizationStateSchema.optional(),
  locationId: z.uuid().optional(),
  orderNumber: orderNumberSchema.optional(),
  refundDue: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional()
    .meta({
      description:
        '`true`: only received returns awaiting a refund (not closed without one, something due, the order still holds money)',
    }),
});

export const waiveReturnRefundRequestSchema = z
  .object({ note: z.string().trim().min(1).max(500) })
  .meta({
    id: 'WaiveReturnRefundRequest',
    description: 'Why no refund is made for this return',
  });
export type WaiveReturnRefundRequest = z.output<
  typeof waiveReturnRefundRequestSchema
>;

export type ReturnAuthorizationDto = z.infer<typeof returnAuthorizationSchema>;
export type ReturnAuthorizationPageDto = z.infer<
  typeof returnAuthorizationPageSchema
>;
export type ListReturnsQuery = z.infer<typeof listReturnsQuerySchema>;
export type CreateReturnRequest = z.output<typeof createReturnRequestSchema>;
export type UpdateReturnRequest = z.output<typeof updateReturnRequestSchema>;
