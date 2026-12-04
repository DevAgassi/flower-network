import { sql } from 'drizzle-orm';
import {
  boolean,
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
import { orders } from '../orders/orders.schema.js';

/** A condition the cart must meet (PRI-02). */
export const promotionRuleType = pgEnum('promotion_rule_type', [
  'item_total',
  'product',
  'taxon',
  'location',
]);

/** What a promotion gives (PRI-02). */
export const promotionActionType = pgEnum('promotion_action_type', [
  'order_discount',
  'line_discount',
  'free_shipping',
]);

/**
 * A discount campaign (PRI-02): rules say who gets it, actions say what it
 * gives, coupon codes reach it. Never deleted, only deactivated.
 */
export const promotions = pgTable(
  'promotions',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Staff-facing name. */
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),
    active: boolean('active').notNull().default(true),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** Most uses over all codes; null = unlimited. */
    usageLimit: integer('usage_limit'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check(
      'promotions_dates_order',
      sql`${t.startsAt} is null or ${t.expiresAt} is null or ${t.startsAt} < ${t.expiresAt}`,
    ),
    check(
      'promotions_usage_limit_positive',
      sql`${t.usageLimit} is null or ${t.usageLimit} > 0`,
    ),
  ],
);

/** A condition of a promotion; `config` is validated per type (`promotions.contract.ts`). */
export const promotionRules = pgTable(
  'promotion_rules',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    promotionId: uuid('promotion_id')
      .notNull()
      .references(() => promotions.id, { onDelete: 'cascade' }),
    type: promotionRuleType('type').notNull(),
    /** Money as decimal strings. */
    config: jsonb('config').notNull(),
  },
  (t) => [
    uniqueIndex('promotion_rules_promotion_type_unique').on(
      t.promotionId,
      t.type,
    ),
  ],
);

/** What a promotion gives; one action per type. */
export const promotionActions = pgTable(
  'promotion_actions',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    promotionId: uuid('promotion_id')
      .notNull()
      .references(() => promotions.id, { onDelete: 'cascade' }),
    type: promotionActionType('type').notNull(),
    /** Money as decimal strings. */
    config: jsonb('config').notNull(),
  },
  (t) => [
    uniqueIndex('promotion_actions_promotion_type_unique').on(
      t.promotionId,
      t.type,
    ),
  ],
);

/** The text a customer types; many codes may lead to one promotion. */
export const couponCodes = pgTable(
  'coupon_codes',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    promotionId: uuid('promotion_id')
      .notNull()
      .references(() => promotions.id, { onDelete: 'cascade' }),
    /** Normalized: upper case. */
    code: varchar('code', { length: 32 }).notNull(),
    /** Most uses of this code; null = unlimited. */
    usageLimit: integer('usage_limit'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('coupon_codes_code_unique').on(t.code),
    index('coupon_codes_promotion_idx').on(t.promotionId),
    check(
      'coupon_codes_code_format',
      sql`${t.code} ~ '^[A-Z0-9][A-Z0-9_-]{2,31}$'`,
    ),
    check(
      'coupon_codes_usage_limit_positive',
      sql`${t.usageLimit} is null or ${t.usageLimit} > 0`,
    ),
  ],
);

/**
 * One use of a promotion by an order. `released_at` is set when the order is
 * cancelled or its pickup expires; the row stays for history. Usage =
 * redemptions with `released_at is null`.
 */
export const promotionRedemptions = pgTable(
  'promotion_redemptions',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    promotionId: uuid('promotion_id')
      .notNull()
      .references(() => promotions.id),
    couponCodeId: uuid('coupon_code_id')
      .notNull()
      .references(() => couponCodes.id, { onDelete: 'restrict' }),
    /** FK only to declare it; written and read by `Promotions`. */
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    releasedAt: timestamp('released_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('promotion_redemptions_order_unique').on(t.orderId),
    index('promotion_redemptions_promotion_active_idx')
      .on(t.promotionId)
      .where(sql`${t.releasedAt} is null`),
    index('promotion_redemptions_code_active_idx')
      .on(t.couponCodeId)
      .where(sql`${t.releasedAt} is null`),
  ],
);

export type PromotionRow = typeof promotions.$inferSelect;
export type CouponCodeRow = typeof couponCodes.$inferSelect;
