import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, gt, inArray, lte, ne, sql } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { cartItems, carts } from './cart.schema.js';

/** A cart as stored: lines in the order they were first added. */
export interface StoredCart {
  id: string;
  locationId: string | null;
  /** The coupon code the customer entered (PRI-02). */
  couponCodeId: string | null;
  expiresAt: Date;
  items: { variantId: string; qty: number }[];
}

export type SetItemResult = 'ok' | 'not_found' | 'too_many_lines';

/**
 * Storage of carts (ADR-9). The only code that touches `carts` and
 * `cart_items`; another implementation (Redis) can replace it without
 * changes elsewhere. Carts are addressed by the hash of their token; an
 * expired cart is never returned, whatever the cleanup has done.
 */
export interface CartRepository {
  create(input: {
    tokenHash: string;
    locationId: string | null;
    expiresAt: Date;
  }): Promise<StoredCart>;
  /** The live cart of a token hash, or null. */
  find(
    tokenHash: string,
    now: Date,
    db?: Database | Transaction,
  ): Promise<StoredCart | null>;
  /** Like `find`, locking the cart row until `tx` ends. */
  lock(
    tokenHash: string,
    now: Date,
    tx: Transaction,
  ): Promise<StoredCart | null>;
  /** Sets the store and the expiry; false when the cart is gone. */
  setLocation(
    cartId: string,
    locationId: string,
    expiresAt: Date,
  ): Promise<boolean>;
  /** Sets (or clears, with null) the coupon code and the expiry; false when the cart is gone. */
  setCoupon(
    cartId: string,
    couponCodeId: string | null,
    expiresAt: Date,
    db?: Database | Transaction,
  ): Promise<boolean>;
  /**
   * Sets the quantity of a line, adding it when missing, and the expiry. A
   * new line beyond `maxLines` is refused; the cart row is locked meanwhile.
   */
  setItem(
    cartId: string,
    item: { variantId: string; qty: number },
    expiresAt: Date,
    maxLines: number,
  ): Promise<SetItemResult>;
  /** Removes a line (no-op when absent) and sets the expiry; false when the cart is gone. */
  removeItem(
    cartId: string,
    variantId: string,
    expiresAt: Date,
  ): Promise<boolean>;
  delete(cartId: string, db?: Database | Transaction): Promise<void>;
  /** Deletes up to `limit` carts expired at `now`; returns how many. */
  deleteExpired(now: Date, limit: number): Promise<number>;
}

/** The cart row, unless it expired meanwhile: a write must not revive an expired cart. */
const liveCart = (cartId: string) =>
  and(eq(carts.id, cartId), gt(carts.expiresAt, sql`now()`));

export const CART_REPOSITORY = Symbol('CART_REPOSITORY');

/** `CartRepository` on PostgreSQL (`carts`, `cart_items`). */
@Injectable()
export class PgCartRepository implements CartRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async create(input: {
    tokenHash: string;
    locationId: string | null;
    expiresAt: Date;
  }): Promise<StoredCart> {
    const [row] = await this.db.insert(carts).values(input).returning({
      id: carts.id,
      locationId: carts.locationId,
      couponCodeId: carts.couponCodeId,
      expiresAt: carts.expiresAt,
    });
    return { ...row!, items: [] };
  }

  find(
    tokenHash: string,
    now: Date,
    db: Database | Transaction = this.db,
  ): Promise<StoredCart | null> {
    return this.read(db, tokenHash, now, false);
  }

  lock(
    tokenHash: string,
    now: Date,
    tx: Transaction,
  ): Promise<StoredCart | null> {
    return this.read(tx, tokenHash, now, true);
  }

  async setLocation(
    cartId: string,
    locationId: string,
    expiresAt: Date,
  ): Promise<boolean> {
    const rows = await this.db
      .update(carts)
      .set({ locationId, expiresAt })
      .where(liveCart(cartId))
      .returning({ id: carts.id });
    return rows.length > 0;
  }

  async setCoupon(
    cartId: string,
    couponCodeId: string | null,
    expiresAt: Date,
    db: Database | Transaction = this.db,
  ): Promise<boolean> {
    const rows = await db
      .update(carts)
      .set({ couponCodeId, expiresAt })
      .where(liveCart(cartId))
      .returning({ id: carts.id });
    return rows.length > 0;
  }

  setItem(
    cartId: string,
    item: { variantId: string; qty: number },
    expiresAt: Date,
    maxLines: number,
  ): Promise<SetItemResult> {
    return this.db.transaction(async (tx) => {
      const [cart] = await tx
        .select({ id: carts.id })
        .from(carts)
        .where(liveCart(cartId))
        .for('update');
      if (!cart) return 'not_found';
      const [others] = await tx
        .select({ n: count() })
        .from(cartItems)
        .where(
          and(
            eq(cartItems.cartId, cartId),
            ne(cartItems.variantId, item.variantId),
          ),
        );
      const [existing] = await tx
        .select({ id: cartItems.id })
        .from(cartItems)
        .where(
          and(
            eq(cartItems.cartId, cartId),
            eq(cartItems.variantId, item.variantId),
          ),
        );
      if (!existing && others!.n >= maxLines) return 'too_many_lines';
      await tx
        .insert(cartItems)
        .values({ cartId, ...item })
        .onConflictDoUpdate({
          target: [cartItems.cartId, cartItems.variantId],
          set: { qty: item.qty, updatedAt: sql`now()` },
        });
      await tx.update(carts).set({ expiresAt }).where(eq(carts.id, cartId));
      return 'ok';
    });
  }

  removeItem(
    cartId: string,
    variantId: string,
    expiresAt: Date,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .update(carts)
        .set({ expiresAt })
        .where(liveCart(cartId))
        .returning({ id: carts.id });
      if (!rows.length) return false;
      await tx
        .delete(cartItems)
        .where(
          and(eq(cartItems.cartId, cartId), eq(cartItems.variantId, variantId)),
        );
      return true;
    });
  }

  async delete(
    cartId: string,
    db: Database | Transaction = this.db,
  ): Promise<void> {
    await db.delete(carts).where(eq(carts.id, cartId));
  }

  async deleteExpired(now: Date, limit: number): Promise<number> {
    // A bounded batch keeps each statement short; the caller repeats.
    const batch = this.db
      .select({ id: carts.id })
      .from(carts)
      .where(lte(carts.expiresAt, now))
      .limit(limit);
    const rows = await this.db
      .delete(carts)
      .where(inArray(carts.id, batch))
      .returning({ id: carts.id });
    return rows.length;
  }

  private async read(
    db: Database | Transaction,
    tokenHash: string,
    now: Date,
    forUpdate: boolean,
  ): Promise<StoredCart | null> {
    const query = db
      .select({
        id: carts.id,
        locationId: carts.locationId,
        couponCodeId: carts.couponCodeId,
        expiresAt: carts.expiresAt,
      })
      .from(carts)
      .where(and(eq(carts.tokenHash, tokenHash), gt(carts.expiresAt, now)));
    const [cart] = forUpdate ? await query.for('update') : await query;
    if (!cart) return null;
    const items = await db
      .select({ variantId: cartItems.variantId, qty: cartItems.qty })
      .from(cartItems)
      .where(eq(cartItems.cartId, cart.id))
      // UUIDv7 ids sort by creation: lines keep the order they were added in.
      .orderBy(asc(cartItems.id));
    return { ...cart, items };
  }
}
