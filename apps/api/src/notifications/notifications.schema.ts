import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { orders } from '../orders/orders.schema.js';

export const notificationStatus = pgEnum('notification_status', [
  'pending',
  'sent',
  'failed',
]);

/**
 * One message to one recipient over one channel (NTF-01). Written by
 * `Notifications.enqueue` in the caller's transaction, delivered by the
 * outbox handler, deleted after the retention period (the recipient is
 * personal data).
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** The channel that delivers it: `email`, `sms` or `viber`. */
    channel: varchar('channel', { length: 30 }).notNull(),
    /** Template id (`staff.test`). */
    template: varchar('template', { length: 100 }).notNull(),
    /** BCP 47 tag asked for; rendering falls back when it is not supported. */
    locale: varchar('locale', { length: 35 }).notNull(),
    /** Address on the channel: an email address, or an E.164 phone number. */
    recipient: varchar('recipient', { length: 254 }).notNull(),
    /** Validated template variables; the text is rendered at send time. */
    variables: jsonb('variables')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    status: notificationStatus('status').notNull().default('pending'),
    /** Failed delivery attempts so far. */
    attempts: integer('attempts').notNull().default(0),
    /** The last delivery error, truncated; never shown to customers. */
    lastError: text('last_error'),
    /** Caller-chosen key that makes `enqueue` idempotent. */
    dedupeKey: varchar('dedupe_key', { length: 200 }).unique(),
    /** The order it is about; removed with the order. */
    orderId: uuid('order_id').references(() => orders.id, {
      onDelete: 'cascade',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [
    check(
      'notifications_sent_at_check',
      sql`(${t.sentAt} IS NOT NULL) = (${t.status} = 'sent')`,
    ),
    check('notifications_attempts_check', sql`${t.attempts} >= 0`),
    index('notifications_status_created_idx').on(t.status, t.createdAt),
    index('notifications_order_idx').on(t.orderId),
  ],
);

export type Notification = typeof notifications.$inferSelect;
