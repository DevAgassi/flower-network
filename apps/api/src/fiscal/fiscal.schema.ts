import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  check,
  date,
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

/**
 * Which software cash register a document belongs to (FSC-02): a store's
 * counter, or the network's one online register for money paid and refunded
 * on the internet.
 */
export const fiscalRegister = pgEnum('fiscal_register', ['counter', 'online']);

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
  /** Online `sale`, `return`: `payments.provider` that moved the money. */
  paymentProvider?: string;
  /** Online `sale`, `return`: the payment's or refund's provider reference. */
  paymentRef?: string | null;
  /** Cash `sale`, `return` at the counter: the shift's rounding step (minor units). */
  cashRoundingStep?: number;
}

/**
 * A fiscal shift of the online register (FSC-02). Opened by its first
 * receipt (`FiscalDocuments.recordOnlineReceipt`, with its `shift_open`
 * document), closed with a `shift_close` once its business day in the network
 * time zone has ended or it has been open 23 hours. At most one is open.
 */
export const fiscalOnlineShifts = pgTable(
  'fiscal_online_shifts',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** `FiscalProvider.name` its documents are registered with. */
    provider: varchar('provider', { length: 30 }).notNull(),
    /** The network-time-zone date it was opened on. */
    businessDay: date('business_day', { mode: 'string' }).notNull(),
    openedAt: timestamp('opened_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [
    check(
      'fiscal_online_shifts_closed',
      sql`${t.closedAt} is null or ${t.closedAt} >= ${t.openedAt}`,
    ),
    // One open shift: every open row has the same key.
    uniqueIndex('fiscal_online_shifts_one_open')
      .on(sql`(${t.closedAt} is null)`)
      .where(sql`${t.closedAt} is null`),
    index('fiscal_online_shifts_opened_at_idx').on(t.openedAt),
  ],
);

export type FiscalOnlineShift = typeof fiscalOnlineShifts.$inferSelect;

/**
 * One document of a software cash register: a fiscal shift open or close, a
 * sale or return receipt, a service receipt. The counter register of a store
 * (FSC-01) or the online register of the network (FSC-02). Recorded by
 * `FiscalDocuments` in the transaction of the money change; registered at the
 * provider by `FiscalRegistrar`, one at a time per register in `seq` order.
 */
export const fiscalDocuments = pgTable(
  'fiscal_documents',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Registration order within a register. */
    seq: bigint('seq', { mode: 'bigint' })
      .notNull()
      .generatedAlwaysAsIdentity(),
    register: fiscalRegister('register').notNull().default('counter'),
    /**
     * Counter: the store (one counter = one register). Online: the order's
     * store on a receipt, null on a shift document.
     */
    locationId: uuid('location_id').references(() => locations.id),
    /** Counter documents only. */
    cashShiftId: uuid('cash_shift_id').references(() => cashShifts.id),
    /** Online documents only. */
    onlineShiftId: uuid('online_shift_id').references(
      () => fiscalOnlineShifts.id,
    ),
    kind: fiscalDocumentKind('kind').notNull(),
    state: fiscalDocumentState('state').notNull().default('pending'),
    /** `FiscalProvider.name` that registers it (`stub`). */
    provider: varchar('provider', { length: 30 }).notNull(),
    /** `sale`, `return` only. */
    method: fiscalPaymentMethod('method'),
    /** Minor units; set for receipts and service receipts, null for shifts. */
    amount: bigint('amount', { mode: 'bigint' }),
    /**
     * Signed cash rounding of a counter cash receipt (POS-07); the drawer
     * moved `amount + cash_rounding`. 0 for card, online and service documents.
     */
    cashRounding: bigint('cash_rounding', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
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
    /**
     * Who made the operation. Counter: the cashier on the receipt. Online:
     * the person who refunded, null when the system acted (a payment, a
     * shift); the online register signs with its own cashier.
     */
    userId: uuid('user_id').references(() => users.id),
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
      'fiscal_documents_cash_rounding',
      sql`${t.cashRounding} = 0 or (${t.kind} in ('sale', 'return') and ${t.method} = 'cash')`,
    ),
    check(
      'fiscal_documents_amount',
      sql`case when ${t.kind} in ('shift_open', 'shift_close') then ${t.amount} is null else ${t.amount} is not null and ${t.amount} > 0 end`,
    ),
    check(
      'fiscal_documents_method',
      sql`(${t.kind} in ('sale', 'return')) = (${t.method} is not null)`,
    ),
    check(
      'fiscal_documents_register',
      sql`case ${t.register}
        when 'counter' then ${t.locationId} is not null and ${t.cashShiftId} is not null and ${t.onlineShiftId} is null and ${t.userId} is not null
          and (${t.kind} not in ('sale', 'return') or ${t.cashOperationId} is not null)
        else ${t.cashShiftId} is null and ${t.onlineShiftId} is not null and ${t.cashOperationId} is null
          and ${t.kind} in ('shift_open', 'sale', 'return', 'shift_close')
          and (${t.locationId} is null) = (${t.kind} in ('shift_open', 'shift_close'))
      end`,
    ),
    check(
      'fiscal_documents_links',
      sql`case ${t.kind}
        when 'sale' then ${t.orderId} is not null and ${t.paymentId} is not null and ${t.refundId} is null
        when 'return' then ${t.orderId} is not null and ${t.paymentId} is not null and ${t.refundId} is not null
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
    // One shift open and one close per online shift.
    uniqueIndex('fiscal_documents_online_shift_open_unique')
      .on(t.onlineShiftId)
      .where(sql`${t.kind} = 'shift_open'`),
    uniqueIndex('fiscal_documents_online_shift_close_unique')
      .on(t.onlineShiftId)
      .where(sql`${t.kind} = 'shift_close'`),
    // One sale receipt per payment; one document per refund and cash operation.
    uniqueIndex('fiscal_documents_sale_payment_unique')
      .on(t.paymentId)
      .where(sql`${t.kind} = 'sale'`),
    uniqueIndex('fiscal_documents_refund_unique').on(t.refundId),
    uniqueIndex('fiscal_documents_cash_operation_unique').on(t.cashOperationId),
    // The registrar's queues: the oldest pending document of a store's
    // counter, and of the online register.
    index('fiscal_documents_pending_queue_idx')
      .on(t.locationId, t.seq)
      .where(sql`${t.state} = 'pending' and ${t.register} = 'counter'`),
    index('fiscal_documents_online_pending_queue_idx')
      .on(t.seq)
      .where(sql`${t.state} = 'pending' and ${t.register} = 'online'`),
    // The sweep: stores with a pending document that is due.
    index('fiscal_documents_pending_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.state} = 'pending'`),
    index('fiscal_documents_location_id_idx').on(t.locationId, t.id),
    index('fiscal_documents_cash_shift_idx').on(t.cashShiftId, t.seq),
    index('fiscal_documents_online_shift_idx').on(t.onlineShiftId, t.seq),
    index('fiscal_documents_order_idx').on(t.orderId),
    index('fiscal_documents_payment_idx').on(t.paymentId),
  ],
);

export type FiscalDocument = typeof fiscalDocuments.$inferSelect;
