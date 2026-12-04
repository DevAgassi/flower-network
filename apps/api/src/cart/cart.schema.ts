import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { productVariants } from '../catalog/catalog.schema.js';
import { locations } from '../locations/locations.schema.js';
import { couponCodes } from '../pricing/pricing.schema.js';

/**
 * A storefront cart (CRT-01, ADR-9): its own entity, not an order. The
 * customer holds a random token; only its SHA-256 is stored. Read and written
 * only through `CartRepository`. Deleted by the hourly cleanup once
 * `expires_at` has passed.
 */
export const carts = pgTable(
  'carts',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Hex SHA-256 of the cart token. */
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    /** The store the customer buys from; null until chosen. */
    locationId: uuid('location_id').references(() => locations.id),
    /** The coupon code the customer entered (PRI-02); null when none. */
    couponCodeId: uuid('coupon_code_id').references(() => couponCodes.id, {
      onDelete: 'set null',
    }),
    /** Moved forward on every change (sliding expiry). */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('carts_token_hash_unique').on(t.tokenHash),
    index('carts_expires_at_idx').on(t.expiresAt),
  ],
);

/** Largest quantity of one line; the `cart_items_qty_range` check repeats it. */
export const MAX_CART_QTY = 99;

/**
 * One variant in a cart. Holds no price: the price is always read live from
 * the catalog; the order snapshots it at checkout.
 */
export const cartItems = pgTable(
  'cart_items',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    qty: integer('qty').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('cart_items_cart_variant_unique').on(t.cartId, t.variantId),
    check('cart_items_qty_range', sql`${t.qty} between 1 and 99`),
  ],
);

export type CartRow = typeof carts.$inferSelect;
export type CartItemRow = typeof cartItems.$inferSelect;
