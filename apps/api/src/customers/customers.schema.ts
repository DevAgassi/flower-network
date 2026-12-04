import { sql } from 'drizzle-orm';
import { check, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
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
