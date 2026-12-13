import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { users } from '../identity/identity.schema.js';
import { locations } from '../locations/locations.schema.js';
import { orders } from '../orders/orders.schema.js';
import { payments, refunds } from '../payments/payments.schema.js';
import { cashOperations, cashShifts } from '../pos/pos.schema.js';
import type { StoredReceiptLine } from './receipt-lines.js';

export const fiscalDocumentKind = pgEnum('fiscal_document_kind', [
  'shift_open',
  'sale',
  'return',
  'cash_in',
  'cash_out',
  'shift_close',
]);

export const fiscalDocumentState = pgEnum('fiscal_document_state', [
  'pending',
  'registered',
  'failed',
]);

export const fiscalPaymentMethod = pgEnum('fiscal_payment_method', [
  'cash',
  'card',
]);

/**
 * Kind-specific content, snapshotted when the document is recorded so the
 * registration does not read other modules' tables. Money as decimal strings.
 */
export interface FiscalPayload {
  /** `shift_open`: the counted opening cash. */
  openingCash?: string;
  /** `sale`, `return`: the order number shown on the receipt. */
  orderNumber?: string;
  /** `sale`, `return`: the receipt lines; their amounts add up to `amount`. */
  lines?: StoredReceiptLine[];
}

/**
 * One document of a store's software cash register (FSC-01): a fiscal shift
 * open or close, a sale or return receipt, a service receipt. Recorded by
 * `FiscalDocuments` in the transaction of the cash change; registered at the
 * provider by `FiscalRegistrar`, one at a time per store in `seq` order.
 */
export const fiscalDocuments = pgTable(
  'fiscal_documents',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Registration order within a store. */
    seq: bigint('seq', { mode: 'bigint' })
      .notNull()
      .generatedAlwaysAsIdentity(),
    /** The store: one counter = one register. */
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    cashShiftId: uuid('cash_shift_id')
      .notNull()
      .references(() => cashShifts.id),
    kind: fiscalDocumentKind('kind').notNull(),
    state: fiscalDocumentState('state').notNull().default('pending'),
    /** `FiscalProvider.name` that registers it (`stub`). */
    provider: varchar('provider', { length: 30 }).notNull(),
    /** `sale`, `return` only. */
    method: fiscalPaymentMethod('method'),
    /** Minor units; set for receipts and service receipts, null for shifts. */
    amount: bigint('amount', { mode: 'bigint' }),
    payload: jsonb('payload').$type<FiscalPayload>().notNull().default({}),
    orderId: uuid('order_id').references(() => orders.id),
    paymentId: uuid('payment_id').references(() => payments.id),
    refundId: uuid('refund_id').references(() => refunds.id),
    cashOperationId: uuid('cash_operation_id').references(
      () => cashOperations.id,
    ),
    /** A return: the sale document of the refunded payment, when there is one. */
    relatedDocumentId: uuid('related_document_id').references(
      (): AnyPgColumn => fiscalDocuments.id,
    ),
    /** Who made the operation; the cashier on the receipt. */
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** Failed registration attempts so far (transient and permanent). */
    attempts: integer('attempts').notNull().default(0),
    /** The last provider error, truncated. */
    lastError: text('last_error'),
    /** Not registered before this moment (backoff after a transient error). */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    fiscalNumber: varchar('fiscal_number', { length: 64 }),
    providerRef: varchar('provider_ref', { length: 128 }),
    receiptUrl: text('receipt_url'),
    registeredAt: timestamp('registered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      'fiscal_documents_registered',
      sql`(${t.state} = 'registered') = (${t.registeredAt} is not null and ${t.fiscalNumber} is not null and ${t.providerRef} is not null)`,
    ),
    check(
      'fiscal_documents_failed',
      sql`${t.state} <> 'failed' or ${t.lastError} is not null`,
    ),
    check('fiscal_documents_attempts', sql`${t.attempts} >= 0`),
    check(
      'fiscal_documents_amount',
      sql`case when ${t.kind} in ('shift_open', 'shift_close') then ${t.amount} is null else ${t.amount} is not null and ${t.amount} > 0 end`,
    ),
    check(
      'fiscal_documents_method',
      sql`(${t.kind} in ('sale', 'return')) = (${t.method} is not null)`,
    ),
    check(
      'fiscal_documents_links',
      sql`case ${t.kind}
        when 'sale' then ${t.orderId} is not null and ${t.paymentId} is not null and ${t.refundId} is null and ${t.cashOperationId} is not null
        when 'return' then ${t.orderId} is not null and ${t.paymentId} is not null and ${t.refundId} is not null and ${t.cashOperationId} is not null
        when 'cash_in' then ${t.orderId} is null and ${t.paymentId} is null and ${t.refundId} is null and ${t.cashOperationId} is not null
        when 'cash_out' then ${t.orderId} is null and ${t.paymentId} is null and ${t.refundId} is null and ${t.cashOperationId} is not null
        else ${t.orderId} is null and ${t.paymentId} is null and ${t.refundId} is null and ${t.cashOperationId} is null
      end`,
    ),
    check(
      'fiscal_documents_related',
      sql`${t.relatedDocumentId} is null or ${t.kind} = 'return'`,
    ),
    uniqueIndex('fiscal_documents_seq_unique').on(t.seq),
    // One fiscal shift open and one close per cash shift.
    uniqueIndex('fiscal_documents_shift_open_unique')
      .on(t.cashShiftId)
      .where(sql`${t.kind} = 'shift_open'`),
    uniqueIndex('fiscal_documents_shift_close_unique')
      .on(t.cashShiftId)
      .where(sql`${t.kind} = 'shift_close'`),
    // One receipt per counter payment, refund and cash operation.
    uniqueIndex('fiscal_documents_sale_payment_unique')
      .on(t.paymentId)
      .where(sql`${t.kind} = 'sale'`),
    uniqueIndex('fiscal_documents_refund_unique').on(t.refundId),
    uniqueIndex('fiscal_documents_cash_operation_unique').on(t.cashOperationId),
    // The registrar's queue: the oldest pending document of a store.
    index('fiscal_documents_pending_queue_idx')
      .on(t.locationId, t.seq)
      .where(sql`${t.state} = 'pending'`),
    // The sweep: stores with a pending document that is due.
    index('fiscal_documents_pending_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.state} = 'pending'`),
    index('fiscal_documents_location_id_idx').on(t.locationId, t.id),
    index('fiscal_documents_cash_shift_idx').on(t.cashShiftId, t.seq),
    index('fiscal_documents_order_idx').on(t.orderId),
    index('fiscal_documents_payment_idx').on(t.paymentId),
  ],
);

export type FiscalDocument = typeof fiscalDocuments.$inferSelect;
