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
 * How one payment was made (init.md §4.6). Online orders pay by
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
