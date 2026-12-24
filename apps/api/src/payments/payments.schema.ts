import { sql } from 'drizzle-orm';
import {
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
import { orders, returnAuthorizations } from '../orders/orders.schema.js';
import { REFUND_REASONS } from './refund-limits.js';

/**
 * How one payment was made (docs/modules/payments/payments.md). Online orders pay by
 * `online_card`; the POS ones (POS-01, POS-05) by cash or card at the counter.
 */
export const paymentMethod = pgEnum('payment_method', [
  'online_card',
  'pos_cash',
  'pos_card',
]);

/**
 * One payment attempt: `pending` until the provider answers, then
 * `completed` or `failed`, never changed again. Refunds are separate rows
 * (PAY-03).
 */
export const paymentState = pgEnum('payment_state', [
  'pending',
  'completed',
  'failed',
]);

/**
 * A payment attempt for an order (PAY-01). The order learns about it only
 * through `OrderTransitions` (`payment_total`, `payment_state`); this table
 * is the record of who paid what, how and through which provider.
 */
export const payments = pgTable(
  'payments',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    method: paymentMethod('method').notNull(),
    /** `PaymentProvider.name` of the provider that took it (`fake` …). */
    provider: varchar('provider', { length: 50 }).notNull(),
    /** Minor units of the network currency; what the attempt asked for. */
    amount: bigint('amount', { mode: 'bigint' }).notNull(),
    /**
     * Signed cash rounding of a counter cash payment (POS-07); what the drawer
     * took is `amount + cash_rounding`. 0 for every other payment.
     */
    cashRounding: bigint('cash_rounding', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    state: paymentState('state').notNull().default('pending'),
    /** The provider's id of the payment; null until the provider answers. */
    providerRef: varchar('provider_ref', { length: 200 }),
    /** Where the customer completes a redirect payment (PAY-02 providers). */
    redirectUrl: text('redirect_url'),
    publicMetadata: jsonb('public_metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    privateMetadata: jsonb('private_metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    /** When the outcome (`completed` / `failed`) was recorded. */
    settledAt: timestamp('settled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('payments_order_id_idx').on(t.orderId),
    // One open attempt per order: a second "Pay" gets the same payment,
    // never a second provider session (no double charge).
    uniqueIndex('payments_one_pending_per_order')
      .on(t.orderId)
      .where(sql`${t.state} = 'pending'`),
    uniqueIndex('payments_provider_ref_unique')
      .on(t.provider, t.providerRef)
      .where(sql`${t.providerRef} is not null`),
    check('payments_amount', sql`${t.amount} > 0`),
    check(
      'payments_cash_rounding',
      sql`${t.cashRounding} = 0 or ${t.method} = 'pos_cash'`,
    ),
    check(
      'payments_settled',
      sql`(${t.state} = 'pending') = (${t.settledAt} is null)`,
    ),
  ],
);

export type PaymentRow = typeof payments.$inferSelect;

/** What the app did with a provider's webhook. */
export const paymentEventOutcome = pgEnum('payment_event_outcome', [
  'completed',
  'failed',
  'pending',
  'ignored',
  'mismatch',
]);

/**
 * Every provider webhook the app accepted (PAY-02), stored raw. The unique
 * `(provider, event_key)` makes a repeated webhook a no-op; the row is
 * inserted in the same transaction that settles the payment.
 */
export const paymentEvents = pgTable(
  'payment_events',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    provider: varchar('provider', { length: 50 }).notNull(),
    /** Provider-specific idempotency key (LiqPay: `{payment_id}:{status}`, monobank: `{invoiceId}:{status}:{modifiedDate}`, WayForPay: `{orderReference}:{status}:{reasonCode}`). */
    eventKey: varchar('event_key', { length: 200 }).notNull(),
    /** Null when the event names no attempt of ours. */
    paymentId: uuid('payment_id').references(() => payments.id),
    /** The provider's raw status. */
    status: varchar('status', { length: 50 }).notNull(),
    outcome: paymentEventOutcome('outcome').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('payment_events_provider_event_key').on(t.provider, t.eventKey),
    index('payment_events_payment_id_idx').on(t.paymentId),
  ],
);

export type PaymentEventRow = typeof paymentEvents.$inferSelect;

/** Why money goes back; the values live with the pure limits (`refund-limits.ts`). */
export const refundReason = pgEnum('refund_reason', REFUND_REASONS);

/**
 * `pending`: the refund is recorded and counts against every limit, the
 * provider has not answered (or answered nothing); `completed` / `failed` are
 * final. Only `RefundsService` changes it.
 */
export const refundState = pgEnum('refund_state', [
  'pending',
  'completed',
  'failed',
]);

/**
 * Money sent back for one completed payment (PAY-03, `RF-<n>`). Online
 * payments go back through the provider that took them, counter payments at
 * the counter inside the store's open cash shift. `pending` and `completed`
 * rows count against the limits; `failed` ones do not. Written only by
 * `RefundsService`.
 */
export const refunds = pgTable(
  'refunds',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Human-readable number, shown as `RF-<n>`. */
    number: integer('number').notNull().generatedAlwaysAsIdentity(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    /** The order's store, copied (it never changes, ADR-2): lists and scopes read it. */
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    /** The received return the goods came back in; set exactly for reason `return`. */
    returnAuthorizationId: uuid('return_authorization_id').references(
      () => returnAuthorizations.id,
    ),
    /** Minor units of the network currency. */
    amount: bigint('amount', { mode: 'bigint' }).notNull(),
    /**
     * Signed cash rounding of a counter cash refund (POS-07): the drawer paid
     * out `amount + cash_rounding`. 0 for card and online refunds. No CHECK:
     * the table has no method column, the invariant
     * `cash_rounding_matches_shift_step` guards it.
     */
    cashRounding: bigint('cash_rounding', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    reason: refundReason('reason').notNull(),
    note: varchar('note', { length: 500 }),
    state: refundState('state').notNull().default('pending'),
    /** `payments.provider` of the payment, copied. */
    provider: varchar('provider', { length: 50 }).notNull(),
    /** The provider's id of the refund; null until it answers. */
    providerRef: varchar('provider_ref', { length: 200 }),
    failureReason: varchar('failure_reason', { length: 500 }),
    /** What the person who resolved a `pending` refund wrote. */
    resolutionNote: varchar('resolution_note', { length: 500 }),
    /** `Idempotency-Key` header of the request that created it. */
    idempotencyKey: uuid('idempotency_key').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    resolvedBy: uuid('resolved_by').references(() => users.id),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('refunds_number_unique').on(t.number),
    uniqueIndex('refunds_idempotency_key_unique').on(t.idempotencyKey),
    index('refunds_order_id_idx').on(t.orderId, t.id),
    index('refunds_location_id_idx').on(t.locationId, t.id),
    index('refunds_payment_id_idx').on(t.paymentId),
    index('refunds_state_id_idx').on(t.state, t.id),
    index('refunds_return_authorization_id_idx').on(t.returnAuthorizationId),
    check('refunds_amount', sql`${t.amount} > 0`),
    check(
      'refunds_settled',
      sql`(${t.state} = 'pending') = (${t.settledAt} is null)`,
    ),
    check(
      'refunds_return_link',
      sql`(${t.reason} = 'return') = (${t.returnAuthorizationId} is not null)`,
    ),
    check(
      'refunds_failure_reason',
      sql`(${t.state} = 'failed') = (${t.failureReason} is not null)`,
    ),
    check(
      'refunds_compensation_note',
      sql`${t.reason} <> 'compensation' or ${t.note} is not null`,
    ),
  ],
);

export type RefundRow = typeof refunds.$inferSelect;
export type RefundState = (typeof refundState.enumValues)[number];
