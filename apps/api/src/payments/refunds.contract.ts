import { z } from 'zod';
import { moneyAmount, moneyInput } from '../openapi/money.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { orderNumberSchema } from '../orders/orders.contract.js';
import { REFUND_REASONS } from './refund-limits.js';
import { paymentMethod, refundState } from './payments.schema.js';

/** `RF-<n>`: the number the API shows for a refund. */
export function formatRefundNumber(n: number): string {
  return `RF-${n}`;
}

export const refundReasonSchema = z.enum(REFUND_REASONS).meta({
  id: 'RefundReason',
  description:
    'return: goods came back (a received return, up to its value); order_cancelled: the order was cancelled or expired after it was paid (up to what is left of the payment); overpayment: the customer paid more than the order costs (up to the surplus); compensation: a complaint or a failed delivery fee, completed or returned orders only, needs a note',
});

export const refundStateSchema = z.enum(refundState.enumValues).meta({
  id: 'RefundState',
  description:
    'pending: asked, the provider did not answer, a person resolves it, counts against every limit; completed: money is back; failed: refused, counts for nothing',
});

export const refundIdSchema = z.uuid();

const note = z.string().trim().min(1).max(500);

export const createRefundRequestSchema = z
  .object({
    paymentId: z.uuid().meta({
      description:
        'The completed payment to refund; an order paid twice needs one refund per payment',
    }),
    amount: moneyInput
      .refine((v) => v > 0n, 'Amount must be positive')
      .meta({ description: 'Minor units, at most the limit of the reason' }),
    reason: refundReasonSchema,
    returnId: z.uuid().optional().meta({
      description: 'The received return of the order; required for `return`',
    }),
    note: note.optional().meta({
      description: 'Required for `compensation`',
    }),
  })
  .refine(
    (b) => (b.reason === 'return') === (b.returnId !== undefined),
    'returnId goes with the reason "return" and with no other',
  )
  .refine(
    (b) => b.reason !== 'compensation' || b.note !== undefined,
    'A note is required for the reason "compensation"',
  )
  .meta({ id: 'CreateRefundRequest' });
export type CreateRefundRequest = z.output<typeof createRefundRequestSchema>;

export const resolveRefundRequestSchema = z
  .object({
    outcome: z.enum(['completed', 'failed']).meta({
      description:
        'What the provider did, as found in its merchant cabinet: `completed` (the money went back) or `failed` (it did not)',
    }),
    note,
    providerRef: z.string().trim().min(1).max(200).optional().meta({
      description: 'The provider reference of the refund, when known',
    }),
  })
  .meta({ id: 'ResolveRefundRequest' });
export type ResolveRefundRequest = z.output<typeof resolveRefundRequestSchema>;

const staffRefSchema = z
  .object({ id: z.uuid(), name: z.string() })
  .meta({ id: 'RefundStaffRef' });

export const refundSchema = z
  .object({
    id: z.uuid(),
    number: z.string().meta({ example: 'RF-42' }),
    orderId: z.uuid(),
    orderNumber: orderNumberSchema,
    locationId: z.uuid().meta({ description: 'The store of the order' }),
    paymentId: z.uuid(),
    paymentMethod: z.enum(paymentMethod.enumValues).meta({
      id: 'RefundPaymentMethod',
      description: 'How the refunded payment was made',
    }),
    provider: z.string().meta({
      description: 'Provider of the payment; `pos` for a counter payment',
    }),
    amount: moneyAmount,
    cashRounding: moneyAmount.meta({
      description:
        'Signed cash rounding of a cash refund at the counter, minor units: the drawer paid out amount + cashRounding. 0 for card and online refunds',
    }),
    reason: refundReasonSchema,
    note: z.string().nullable(),
    state: refundStateSchema,
    returnId: z.uuid().nullable(),
    returnNumber: z.string().nullable().meta({ example: 'RA-7' }),
    failureReason: z.string().nullable(),
    resolutionNote: z.string().nullable(),
    createdBy: staffRefSchema,
    resolvedBy: staffRefSchema.nullable(),
    createdAt: z.iso.datetime(),
    settledAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'Refund' });
export type RefundDto = z.infer<typeof refundSchema>;

export const refundPageSchema = pageSchema(refundSchema, 'RefundPage');
export type RefundPageDto = z.infer<typeof refundPageSchema>;

export const listRefundsQuerySchema = z.object({
  ...paginationQuery,
  state: refundStateSchema.optional(),
  locationId: z.uuid().optional(),
  orderNumber: orderNumberSchema.optional(),
  returnId: z.uuid().optional(),
});
export type ListRefundsQuery = z.infer<typeof listRefundsQuerySchema>;

const limitsSchema = z
  .object({
    return: moneyAmount.nullable(),
    order_cancelled: moneyAmount.nullable(),
    overpayment: moneyAmount.nullable(),
    compensation: moneyAmount.nullable(),
  })
  .meta({
    id: 'RefundLimits',
    description:
      'What can be refunded now to the payment for each reason; null when the reason is not allowed now (the order state, the payment state)',
  });

export const refundablePaymentSchema = z
  .object({
    id: z.uuid(),
    method: z.enum(paymentMethod.enumValues).meta({
      id: 'RefundablePaymentMethod',
      description: 'How the payment was made',
    }),
    provider: z.string(),
    state: z.enum(['pending', 'completed', 'failed']).meta({
      id: 'RefundablePaymentState',
    }),
    amount: moneyAmount,
    refunded: moneyAmount.meta({
      description: 'Pending and completed refunds of this payment',
    }),
    refundable: moneyAmount.meta({
      description:
        'What is left of the payment: `amount - refunded`; `0` unless the payment is completed',
    }),
    limits: limitsSchema,
  })
  .meta({ id: 'RefundablePayment' });

export const orderRefundsSchema = z
  .object({
    refunds: z.array(refundSchema),
    payments: z.array(refundablePaymentSchema),
  })
  .meta({ id: 'OrderRefunds' });
export type OrderRefundsDto = z.infer<typeof orderRefundsSchema>;
