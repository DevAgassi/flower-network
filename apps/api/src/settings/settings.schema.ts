import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { users } from '../identity/identity.schema.js';

/**
 * Business facts of the installation (PLT-17): one currency, country, time
 * zone and default language for the whole network. At most one row
 * (`singleton` is unique and always true); the migration inserts the defaults.
 */
export const settings = pgTable(
  'settings',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    singleton: boolean('singleton').notNull().default(true).unique(),
    /** ISO 4217 code, upper case; amounts everywhere are minor units of it. */
    currency: char('currency', { length: 3 }).notNull(),
    /** ISO 3166-1 alpha-2, upper case. */
    country: char('country', { length: 2 }).notNull(),
    /** IANA time zone of the network (opening hours, day boundaries). */
    timeZone: text('time_zone').notNull(),
    /** One of the API's LOCALES; null means "use DEFAULT_LOCALE of the app". */
    defaultLocale: text('default_locale'),
    /**
     * Cash rounding step in minor units (POS-07); null = cash is not rounded.
     * A cash shift copies it when it opens.
     */
    cashRoundingStep: integer('cash_rounding_step'),
    /**
     * The largest share of a counter ticket, in whole percent, that staff
     * without `pos:discount_any` may take off alone (POS-06).
     */
    posDiscountLimitPercent: integer('pos_discount_limit_percent')
      .notNull()
      .default(10),
    /** Set by the first successful change; null while nobody confirmed them. */
    configuredAt: timestamp('configured_at', {
      withTimezone: true,
      mode: 'date',
    }),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
    updatedBy: uuid('updated_by').references(() => users.id),
  },
  (t) => [
    check('settings_singleton', sql`${t.singleton}`),
    check(
      'settings_cash_rounding_step',
      sql`${t.cashRoundingStep} is null or ${t.cashRoundingStep} > 1`,
    ),
    check(
      'settings_pos_discount_limit_percent',
      sql`${t.posDiscountLimitPercent} between 0 and 100`,
    ),
  ],
);

export type Settings = typeof settings.$inferSelect;
