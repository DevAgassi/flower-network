import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  lte,
  ne,
  notInArray,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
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

/** How a cart is found: a guest cart by its token's hash, or the cart of an account. */
export type CartKey = { tokenHash: string } | { customerId: string };

/**
 * Storage of carts (ADR-9). The only code that touches `carts` and
 * `cart_items`; another implementation (Redis) can replace it without
 * changes elsewhere. Carts are addressed by their owner; an expired cart is
 * never returned, whatever the cleanup has done.
 */
export interface CartRepository {
  /** A new guest cart. */
  create(input: {
    tokenHash: string;
    locationId: string | null;
    expiresAt: Date;
  }): Promise<StoredCart>;
  /**
   * The cart of an account, created when there is no live one and locked
   * until `tx` ends; sets the expiry, and the store when one is given.
   */
  open(
    tx: Transaction,
    input: {
      customerId: string;
      locationId?: string;
      now: Date;
      expiresAt: Date;
    },
  ): Promise<{ id: string }>;
  /**
   * Moves a live guest cart into the account's cart (opened as `open` does)
   * and deletes it. A variant in both keeps the larger quantity; the guest
   * cart's store and coupon win when set. Only opens the account's cart when
   * there is no such guest cart, so a repeated call changes nothing.
   */
  merge(
    tx: Transaction,
    input: {
      customerId: string;
      guestTokenHash: string;
      now: Date;
      expiresAt: Date;
    },
  ): Promise<void>;
  /**
   * Moves the live cart of the account `from` into the cart of `to` and
   * deletes it (IAM-09). Lines as in `merge`, but the store and the coupon of
   * `to` win when set: that is the cart the customer sees now. No-op without
   * such a cart. The caller has locked both customers.
   */
  join(
    tx: Transaction,
    input: { from: string; to: string; now: Date; expiresAt: Date },
  ): Promise<void>;
  /** The live cart of an owner, or null. */
  find(
    key: CartKey,
    now: Date,
    db?: Database | Transaction,
  ): Promise<StoredCart | null>;
  /** Like `find`, locking the cart row until `tx` ends. */
  lock(key: CartKey, now: Date, tx: Transaction): Promise<StoredCart | null>;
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

  async open(
    tx: Transaction,
    input: {
      customerId: string;
      locationId?: string;
      now: Date;
      expiresAt: Date;
    },
  ): Promise<{ id: string }> {
    const { customerId, locationId, now, expiresAt } = input;
    // An expired cart must not come back with its old lines.
    await tx
      .delete(carts)
      .where(and(eq(carts.customerId, customerId), lte(carts.expiresAt, now)));
    // One statement creates the cart or locks the existing one, so two devices
    // opening it at once end up in the same cart. A cart being ordered
    // meanwhile is waited for; once it is gone a new one is created.
    const [row] = await tx
      .insert(carts)
      .values({ customerId, locationId: locationId ?? null, expiresAt })
      .onConflictDoUpdate({
        target: carts.customerId,
        set: {
          expiresAt,
          updatedAt: now,
          ...(locationId ? { locationId } : {}),
        },
      })
      .returning({ id: carts.id });
    return row!;
  }

  async merge(
    tx: Transaction,
    input: {
      customerId: string;
      guestTokenHash: string;
      now: Date;
      expiresAt: Date;
    },
  ): Promise<void> {
    // Lock order: the account's cart, then the guest cart. Nothing locks them
    // the other way round.
    const account = await this.open(tx, input);
    const guest = await this.lock(
      { tokenHash: input.guestTokenHash },
      input.now,
      tx,
    );
    if (!guest) return;
    await this.moveLines(tx, guest.id, account.id, input.now);
    await tx
      .update(carts)
      .set({
        expiresAt: input.expiresAt,
        ...(guest.locationId ? { locationId: guest.locationId } : {}),
        ...(guest.couponCodeId ? { couponCodeId: guest.couponCodeId } : {}),
      })
      .where(eq(carts.id, account.id));
    await tx.delete(carts).where(eq(carts.id, guest.id));
  }

  async join(
    tx: Transaction,
    input: { from: string; to: string; now: Date; expiresAt: Date },
  ): Promise<void> {
    const { from, to, now, expiresAt } = input;
    // Nobody opens or orders these carts while their customers are locked, and
    // a write of a line locks one cart only: the order of the two is free.
    const source = await this.lock({ customerId: from }, now, tx);
    if (!source) return;
    const target = await this.open(tx, { customerId: to, now, expiresAt });
    await this.moveLines(tx, source.id, target.id, now);
    await tx
      .update(carts)
      .set({
        locationId: sql`coalesce(${carts.locationId}, ${source.locationId}::uuid)`,
        couponCodeId: sql`coalesce(${carts.couponCodeId}, ${source.couponCodeId}::uuid)`,
      })
      .where(eq(carts.id, target.id));
    await tx.delete(carts).where(eq(carts.id, source.id));
  }

  /**
   * Moves the lines of one cart into another; a variant in both keeps the
   * larger quantity. The caller holds both cart rows and every write of a line
   * locks its cart first, so the lines cannot change between the statements.
   */
  private async moveLines(
    tx: Transaction,
    fromCartId: string,
    toCartId: string,
    now: Date,
  ): Promise<void> {
    const source = alias(cartItems, 'source_items');
    await tx
      .update(cartItems)
      .set({ qty: source.qty, updatedAt: now })
      .from(source)
      .where(
        and(
          eq(cartItems.cartId, toCartId),
          eq(source.cartId, fromCartId),
          eq(source.variantId, cartItems.variantId),
          gt(source.qty, cartItems.qty),
        ),
      );
    const present = tx
      .select({ variantId: cartItems.variantId })
      .from(cartItems)
      .where(eq(cartItems.cartId, toCartId));
    // The other lines move as they are: their ids keep the order of adding.
    await tx
      .update(cartItems)
      .set({ cartId: toCartId })
      .where(
        and(
          eq(cartItems.cartId, fromCartId),
          notInArray(cartItems.variantId, present),
        ),
      );
  }

  find(
    key: CartKey,
    now: Date,
    db: Database | Transaction = this.db,
  ): Promise<StoredCart | null> {
    return this.read(db, key, now, false);
  }

  lock(key: CartKey, now: Date, tx: Transaction): Promise<StoredCart | null> {
    return this.read(tx, key, now, true);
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
      // The expiry again: a write that held the row may have moved it forward.
      .where(and(inArray(carts.id, batch), lte(carts.expiresAt, now)))
      .returning({ id: carts.id });
    return rows.length;
  }

  private async read(
    db: Database | Transaction,
    key: CartKey,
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
      .where(
        and(
          'customerId' in key
            ? eq(carts.customerId, key.customerId)
            : eq(carts.tokenHash, key.tokenHash),
          gt(carts.expiresAt, now),
        ),
      );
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
