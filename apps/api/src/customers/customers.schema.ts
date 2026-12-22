import { sql } from 'drizzle-orm';
import {
  check,
  doublePrecision,
  index,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';

/**
 * A person who buys on the storefront and chose to have an account (IAM-03).
 * Signs in with a one-time code sent to the email; the first sign-in creates
 * the row. Never a staff user: those are `users`. Ids are UUIDv7.
 */
export const customers = pgTable(
  'customers',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Stored lowercased: the email is the login and is verified by the code. */
    email: varchar('email', { length: 254 }).notNull().unique(),
    name: varchar('name', { length: 200 }),
    phone: varchar('phone', { length: 32 }),
    /** The chosen language (BCP 47 tag from LOCALES); null = not chosen. */
    locale: varchar('locale', { length: 35 }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check('customers_email_lowercase', sql`${t.email} = lower(${t.email})`),
  ],
);

export type CustomerRow = typeof customers.$inferSelect;

/**
 * A delivery address the customer saved (IAM-06), with its point on the map.
 * Orders never refer to it: a shipment keeps its own copy. Goes with the
 * account. At most `MAX_SAVED_ENTRIES` per customer (`AddressBookService`).
 */
export const customerAddresses = pgTable(
  'customer_addresses',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    /** The customer's own name for it ("Home"); null = none. */
    label: varchar('label', { length: 100 }),
    address: varchar('address', { length: 500 }).notNull(),
    /** WGS 84 point: zone, cost and route depend on it, so always set. */
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('customer_addresses_customer_id_idx').on(t.customerId, t.id),
    check(
      'customer_addresses_not_blank',
      sql`btrim(${t.address}) <> '' and btrim(${t.label}) <> ''`,
    ),
    check(
      'customer_addresses_point',
      sql`${t.latitude} between -90 and 90 and ${t.longitude} between -180 and 180`,
    ),
  ],
);

export type CustomerAddressRow = typeof customerAddresses.$inferSelect;

/**
 * A person the customer sends flowers to (IAM-06). Personal data of someone
 * without an account: stored only when the customer asks, never shown to
 * staff, deleted with the account. Orders keep their own copy.
 */
export const customerRecipients = pgTable(
  'customer_recipients',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 200 }).notNull(),
    phone: varchar('phone', { length: 32 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('customer_recipients_customer_id_idx').on(t.customerId, t.id),
    check(
      'customer_recipients_not_blank',
      sql`btrim(${t.name}) <> '' and btrim(${t.phone}) <> ''`,
    ),
  ],
);

export type CustomerRecipientRow = typeof customerRecipients.$inferSelect;
