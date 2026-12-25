import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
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

/**
 * What a cash operation is: a counter payment, a refund of one (PAY-03) or a
 * manual movement.
 */
export const cashOperationKind = pgEnum('cash_operation_kind', [
  'payment',
  'cash_in',
  'cash_out',
  'refund',
]);

/** How the money moved: through the drawer (`cash`) or the bank terminal. */
export const cashOperationMethod = pgEnum('cash_operation_method', [
  'cash',
  'card',
]);

/**
 * The working period of one store's cash drawer (POS-02). At most one is open
 * per store (partial unique index). The close columns are all null while the
 * shift is open and all set once it is closed; the difference is derived
 * (`counted_cash - expected_cash`), never stored. Amounts are minor units of
 * the network currency.
 */
export const cashShifts = pgTable(
  'cash_shifts',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    openedBy: uuid('opened_by')
      .notNull()
      .references(() => users.id),
    openedAt: timestamp('opened_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    openingCash: bigint('opening_cash', { mode: 'bigint' }).notNull(),
    /**
     * Cash rounding step (minor units) copied from the settings when the
     * shift opened and never changed (POS-07); null = cash not rounded.
     */
    cashRoundingStep: integer('cash_rounding_step'),
    closedBy: uuid('closed_by').references(() => users.id),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /** Computed under the shift lock at close; null while open. */
    expectedCash: bigint('expected_cash', { mode: 'bigint' }),
    countedCash: bigint('counted_cash', { mode: 'bigint' }),
    closeNote: varchar('close_note', { length: 500 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('cash_shifts_one_open_per_location')
      .on(t.locationId)
      .where(sql`${t.closedAt} is null`),
    index('cash_shifts_location_id_idx').on(t.locationId, t.id),
    check(
      'cash_shifts_close_columns',
      sql`(${t.closedBy} is null) = (${t.closedAt} is null)
        and (${t.expectedCash} is null) = (${t.closedAt} is null)
        and (${t.countedCash} is null) = (${t.closedAt} is null)`,
    ),
    check(
      'cash_shifts_cash_rounding_step',
      sql`${t.cashRoundingStep} is null or ${t.cashRoundingStep} > 1`,
    ),
    check(
      'cash_shifts_amounts',
      sql`${t.openingCash} >= 0 and coalesce(${t.expectedCash}, 0) >= 0 and coalesce(${t.countedCash}, 0) >= 0`,
    ),
  ],
);

export type CashShiftRow = typeof cashShifts.$inferSelect;

/**
 * One money movement of a shift: every counter payment (written in the sale's
 * transaction) and every manual cash in / out. The shift totals are computed
 * from this table alone.
 */
export const cashOperations = pgTable(
  'cash_operations',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    shiftId: uuid('shift_id')
      .notNull()
      .references(() => cashShifts.id),
    kind: cashOperationKind('kind').notNull(),
    method: cashOperationMethod('method').notNull(),
    amount: bigint('amount', { mode: 'bigint' }).notNull(),
    /**
     * Signed rounding of a cash payment or refund (POS-07): the drawer took
     * (payment) or paid out (refund) `amount + cash_rounding`. 0 otherwise.
     */
    cashRounding: bigint('cash_rounding', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    paymentId: uuid('payment_id').references(() => payments.id),
    /** Set exactly for a `refund` operation. */
    refundId: uuid('refund_id').references(() => refunds.id),
    orderId: uuid('order_id').references(() => orders.id),
    reason: varchar('reason', { length: 200 }),
    /** Header of a cash in / out request; null for payments. */
    idempotencyKey: uuid('idempotency_key'),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('cash_operations_shift_id_idx').on(t.shiftId, t.id),
    uniqueIndex('cash_operations_payment_id_unique').on(t.paymentId),
    uniqueIndex('cash_operations_refund_id_unique')
      .on(t.refundId)
      .where(sql`${t.refundId} is not null`),
    uniqueIndex('cash_operations_idempotency_key_unique')
      .on(t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    check('cash_operations_amount', sql`${t.amount} > 0`),
    check(
      'cash_operations_cash_rounding',
      sql`${t.cashRounding} = 0 or (${t.method} = 'cash' and ${t.kind}::text in ('payment', 'refund'))`,
    ),
    check('cash_operations_cash_due', sql`${t.amount} + ${t.cashRounding} > 0`),
    // `kind` is compared as text: the migration that adds the enum value
    // cannot use it as an enum literal in the same transaction.
    check(
      'cash_operations_payment_links',
      sql`(${t.kind}::text = 'payment') = (${t.paymentId} is not null and ${t.orderId} is not null)
        and (${t.kind}::text = 'refund') = (${t.refundId} is not null and ${t.orderId} is not null)
        and (${t.kind}::text in ('payment', 'refund') or (${t.paymentId} is null and ${t.orderId} is null))
        and (${t.kind}::text = 'payment' or ${t.paymentId} is null)
        and (${t.kind}::text = 'refund' or ${t.refundId} is null)`,
    ),
    check(
      'cash_operations_manual',
      sql`${t.kind}::text in ('payment', 'refund') or (
        ${t.method} = 'cash'
        and ${t.reason} is not null
        and char_length(${t.reason}) between 1 and 200
        and ${t.idempotencyKey} is not null
      )`,
    ),
  ],
);

export type CashOperationRow = typeof cashOperations.$inferSelect;
export type CashOperationKind = (typeof cashOperationKind.enumValues)[number];
export type CashOperationMethod =
  (typeof cashOperationMethod.enumValues)[number];

/**
 * A manager's permission for one discount above the limit (POS-06): given on
 * the cashier's screen, for this cashier and store, used by at most one sale
 * before `expires_at`. Rows stay as an audit record.
 */
export const posDiscountApprovals = pgTable(
  'pos_discount_approvals',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    cashierId: uuid('cashier_id')
      .notNull()
      .references(() => users.id),
    approverId: uuid('approver_id')
      .notNull()
      .references(() => users.id),
    /** The largest share of the ticket the sale may take off, whole percent. */
    maxPercent: integer('max_percent').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** The sale that used it; null while unused. */
    orderId: uuid('order_id').references(() => orders.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('pos_discount_approvals_order_id_unique').on(t.orderId),
    check(
      'pos_discount_approvals_max_percent',
      sql`${t.maxPercent} between 1 and 100`,
    ),
  ],
);

export type PosDiscountApprovalRow = typeof posDiscountApprovals.$inferSelect;
