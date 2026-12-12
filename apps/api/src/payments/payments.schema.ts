import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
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
import { orders } from '../orders/orders.schema.js';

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
    /** Provider-specific idempotency key (LiqPay: `{payment_id}:{status}`). */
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
