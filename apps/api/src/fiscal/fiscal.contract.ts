import { z } from 'zod';
import { moneyAmount } from '../openapi/money.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import {
  fiscalDocumentKind,
  fiscalDocumentState,
  fiscalPaymentMethod,
  fiscalRegister,
} from './fiscal.schema.js';

export const fiscalDocumentKindSchema = z
  .enum(fiscalDocumentKind.enumValues)
  .meta({ id: 'FiscalDocumentKind' });
export const fiscalDocumentStateSchema = z
  .enum(fiscalDocumentState.enumValues)
  .meta({ id: 'FiscalDocumentState' });
export const fiscalRegisterSchema = z
  .enum(fiscalRegister.enumValues)
  .meta({ id: 'FiscalRegister' });
export const fiscalPaymentMethodSchema = z
  .enum(fiscalPaymentMethod.enumValues)
  .meta({ id: 'FiscalPaymentMethod' });

export const listFiscalDocumentsQuerySchema = z.object({
  ...paginationQuery,
  locationId: z.uuid().optional().meta({
    description:
      'Only documents of this store; omit for every store the user may access',
  }),
  cashShiftId: z
    .uuid()
    .optional()
    .meta({ description: 'Only documents of this cash shift' }),
  onlineShiftId: z
    .uuid()
    .optional()
    .meta({ description: 'Only documents of this online shift' }),
  register: fiscalRegisterSchema.optional().meta({
    description:
      'Only documents of this register: a store counter or the online one',
  }),
  orderId: z
    .uuid()
    .optional()
    .meta({ description: 'Only receipts of this order' }),
  state: fiscalDocumentStateSchema
    .optional()
    .meta({ description: 'Only documents in this state' }),
  kind: fiscalDocumentKindSchema
    .optional()
    .meta({ description: 'Only documents of this kind' }),
});
export type ListFiscalDocumentsQuery = z.infer<
  typeof listFiscalDocumentsQuerySchema
>;

const staffRefSchema = z
  .object({ id: z.uuid(), name: z.string() })
  .meta({ id: 'FiscalStaffRef' });

const fiscalDocumentFields = {
  id: z.uuid(),
  seq: z.string().regex(/^\d+$/).meta({
    description:
      'Registration order, as a string: the documents of one store are registered in this order',
  }),
  register: fiscalRegisterSchema,
  locationId: z.uuid().nullable().meta({
    description:
      "The store: the counter's, or the order's for an online receipt; null for an online shift document",
  }),
  cashShiftId: z.uuid().nullable().meta({
    description: 'Counter documents only',
  }),
  onlineShiftId: z.uuid().nullable().meta({
    description: 'Online documents only',
  }),
  kind: fiscalDocumentKindSchema,
  state: fiscalDocumentStateSchema,
  provider: z.string(),
  method: fiscalPaymentMethodSchema.nullable(),
  amount: moneyAmount.nullable().meta({
    description: 'Null for shift open and close',
  }),
  orderId: z.uuid().nullable(),
  orderNumber: z.string().nullable().meta({
    description: 'Order number on the receipt; null for non-receipts',
  }),
  paymentId: z.uuid().nullable(),
  refundId: z.uuid().nullable(),
  relatedDocumentId: z.uuid().nullable().meta({
    description: 'A return: the sale document of the refunded payment',
  }),
  user: staffRefSchema.nullable().meta({
    description: 'Null for an online document: the system acted',
  }),
  attempts: z.number().int().min(0),
  lastError: z.string().nullable(),
  nextAttemptAt: z.iso.datetime(),
  fiscalNumber: z.string().nullable(),
  providerRef: z.string().nullable(),
  receiptUrl: z.string().nullable(),
  registeredAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
};

export const fiscalDocumentSchema = z
  .object(fiscalDocumentFields)
  .meta({ id: 'FiscalDocument' });
export type FiscalDocumentDto = z.infer<typeof fiscalDocumentSchema>;

export const fiscalDocumentPageSchema = pageSchema(
  fiscalDocumentSchema,
  'FiscalDocumentPage',
);
export type FiscalDocumentPageDto = z.infer<typeof fiscalDocumentPageSchema>;

export const fiscalReceiptLineSchema = z
  .object({
    kind: z.enum(['item', 'shipping']),
    name: z.string(),
    sku: z.string().nullable(),
    quantity: z.number().int().positive(),
    amount: moneyAmount,
  })
  .meta({ id: 'FiscalReceiptLine' });

export const fiscalDocumentDetailSchema = z
  .object({
    ...fiscalDocumentFields,
    paymentProvider: z.string().nullable().meta({
      description: 'Online receipts: the payment provider that moved the money',
    }),
    paymentRef: z.string().nullable().meta({
      description: 'Online receipts: the payment or refund reference at it',
    }),
    openingCash: moneyAmount.nullable().meta({
      description: 'Counted opening cash; set for shift open only',
    }),
    lines: z.array(fiscalReceiptLineSchema).meta({
      description:
        'Receipt lines (empty for non-receipts); they add up to the amount',
    }),
  })
  .meta({ id: 'FiscalDocumentDetail' });
export type FiscalDocumentDetailDto = z.infer<
  typeof fiscalDocumentDetailSchema
>;
