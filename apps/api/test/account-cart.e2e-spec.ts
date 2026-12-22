// The cart of a customer account (IAM-07).
// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { CartCleanup } from '../src/cart/cart-cleanup.service.js';
import {
  CART_REPOSITORY,
  type CartRepository,
} from '../src/cart/cart.repository.js';
import { cartItems, carts } from '../src/cart/cart.schema.js';
import { hashCartToken } from '../src/cart/cart.service.js';
import {
  prices,
  products,
  productVariants,
} from '../src/catalog/catalog.schema.js';
import { CustomerLinks } from '../src/customers/customer-links.js';
import { CustomerSessionStore } from '../src/customers/customer-session.store.js';
import { customers } from '../src/customers/customers.schema.js';
import { CustomersService } from '../src/customers/customers.service.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import {
  shipments,
  shippingRates,
} from '../src/fulfillment/fulfillment.schema.js';
import { users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { StockLedger } from '../src/inventory/stock-ledger.service.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';
import {
  orderAdjustments,
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import { payments } from '../src/payments/payments.schema.js';
import { couponCodes, promotions } from '../src/pricing/pricing.schema.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** Every slug, SKU and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;
const UNKNOWN_TOKEN = 'A'.repeat(43);
const contact = { name: 'Olena Test', phone: '+380 44 000 00 00' };

interface CartBody {
  id: string;
  revision: string;
  locationId: string | null;
  expiresAt: string;
  items: { variantId: string; qty: number }[];
  total: string;
}

type Headers = Record<string, string>;

describe('Account cart (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let OTHER_SHOP: string;
  let ownerId: string;
  let ownerToken: string;
  let rose: string;
  let tulip: string;
  let vase: string;
  let counter = 0;
  const customerIds: string[] = [];
  const guestTokens: string[] = [];
  const promotionIds: string[] = [];

  const http = () => request(app.getHttpServer());

  /** The cart routes with the given identification headers. */
  const cartOf = (headers: Headers) => ({
    get: () => http().get('/cart').set(headers),
    open: (body: object = {}) => http().post('/cart').set(headers).send(body),
    set: (variantId: string, qty: number) =>
      http().put(`/cart/items/${variantId}`).set(headers).send({ qty }),
    location: (locationId: string) =>
      http().put('/cart/location').set(headers).send({ locationId }),
    coupon: (code: string) =>
      http().put('/cart/coupon').set(headers).send({ code }),
    merge: (guestToken: string) =>
      http()
        .post('/cart/merge')
        .set({ ...headers, 'X-Cart-Token': guestToken }),
    order: (cart?: Pick<CartBody, 'id' | 'revision'>) =>
      http()
        .post('/orders')
        .set(headers)
        .send({
          contact,
          shipment: { method: 'pickup' },
          paymentMethod: 'in_store',
          ...(cart ? { cart: { id: cart.id, revision: cart.revision } } : {}),
        }),
  });

  const signIn = async (customerId: string) => {
    const { token } = await app
      .get(CustomerSessionStore)
      .create(customerId, 'email');
    return { 'X-Customer-Token': token };
  };

  /** A new customer with one session ("device"). */
  const newCustomer = async () => {
    const { id } = await app
      .get(CustomersService)
      .signIn({ email: `e2e-cart-${randomUUID()}@example.com` });
    customerIds.push(id);
    const headers = await signIn(id);
    return { id, headers, cart: cartOf(headers) };
  };

  /** A customer whose cart holds `lines` at SHOP; returns the cart as shown. */
  const customerWithCart = async (lines: [string, number][]) => {
    const me = await newCustomer();
    await me.cart.open({ locationId: SHOP }).expect(201);
    for (const [variantId, qty] of lines) {
      await me.cart.set(variantId, qty).expect(200);
    }
    const { body } = await me.cart.get().expect(200);
    return { ...me, shown: body as CartBody };
  };

  const guestCart = async (
    lines: [string, number][],
    locationId?: string,
  ): Promise<string> => {
    const { body } = await http()
      .post('/cart')
      .send(locationId ? { locationId } : {})
      .expect(201);
    const token = body.token as string;
    guestTokens.push(token);
    for (const [variantId, qty] of lines) {
      await cartOf({ 'X-Cart-Token': token }).set(variantId, qty).expect(200);
    }
    return token;
  };

  const qtyOf = (body: unknown) =>
    Object.fromEntries(
      (body as CartBody).items.map((i) => [i.variantId, i.qty]),
    );

  const ordersOf = (cartId: string) =>
    db
      .select({
        id: orders.id,
        number: orders.number,
        customerId: orders.customerId,
        cartTokenHash: orders.cartTokenHash,
      })
      .from(orders)
      .where(eq(orders.cartId, cartId));

  const newVariant = async () => {
    const id = `${TAG}-${++counter}`;
    const auth = { Authorization: `Bearer ${ownerToken}` };
    const { body } = await http()
      .post('/products')
      .set(auth)
      .send({ name: `Flower ${id}`, slug: id, sku: id, price: '12000' })
      .expect(201);
    await http()
      .patch(`/products/${body.id}`)
      .set(auth)
      .send({ status: 'active' })
      .expect(200);
    const variantId = body.variants[0].id as string;
    await receiveStock(db, app.get(StockLedger), SHOP, variantId, 500);
    return variantId;
  };

  /** The code of a new promotion: 10% off the order. */
  const newCoupon = async (): Promise<string> => {
    const auth = { Authorization: `Bearer ${ownerToken}` };
    const id = `${TAG}-${++counter}`;
    const { body } = await http()
      .post('/promotions')
      .set(auth)
      .send({
        name: id,
        active: true,
        rules: [],
        actions: [{ type: 'order_discount', percent: 10 }],
      })
      .expect(201);
    promotionIds.push(body.id);
    const code = id.toUpperCase();
    await http()
      .post(`/promotions/${body.id}/codes`)
      .set(auth)
      .send({ code })
      .expect(201);
    return code;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);

    const place = (suffix: string) =>
      app.get(LocationsService).create({
        name: `${TAG} ${suffix}`,
        kind: 'store',
        address: 'Test street 1',
        latitude: 50.45,
        longitude: 30.52,
        hours: [],
      });
    SHOP = (await place('shop')).id;
    OTHER_SHOP = (await place('other')).id;
    const user = await app.get(UsersService).create({
      email: `e2e-account-cart-${randomUUID()}@example.com`,
      name: 'E2E owner',
      password: randomUUID(),
      role: 'owner',
      locationIds: [],
    });
    ownerId = user.id;
    ownerToken = (await app.get(SessionStore).create(user.id)).token;
    rose = await newVariant();
    tulip = await newVariant();
    vase = await newVariant();
  });

  afterAll(async () => {
    if (!app) return;
    const locationIds = [SHOP, OTHER_SHOP].filter(Boolean);
    if (locationIds.length) {
      const ours = (
        await db
          .select({ id: orders.id })
          .from(orders)
          .where(inArray(orders.locationId, locationIds))
      ).map((o) => o.id);
      if (ours.length) {
        await db
          .delete(orderAdjustments)
          .where(inArray(orderAdjustments.orderId, ours));
        await db.delete(orderItems).where(inArray(orderItems.orderId, ours));
        const ourShipments = db
          .select({ id: shipments.id })
          .from(shipments)
          .where(inArray(shipments.orderId, ours));
        await db
          .delete(shippingRates)
          .where(inArray(shippingRates.shipmentId, ourShipments));
        await db
          .delete(fiscalDocuments)
          .where(inArray(fiscalDocuments.orderId, ours));
        await db.delete(payments).where(inArray(payments.orderId, ours));
        await db.delete(shipments).where(inArray(shipments.orderId, ours));
        await db.delete(orders).where(inArray(orders.id, ours));
      }
    }
    if (guestTokens.length) {
      await db
        .delete(carts)
        .where(inArray(carts.tokenHash, guestTokens.map(hashCartToken)));
    }
    for (const id of customerIds) {
      await app.get(CustomerSessionStore).revokeAll(id);
    }
    if (customerIds.length) {
      // Their carts go with them (ON DELETE CASCADE).
      await db.delete(customers).where(inArray(customers.id, customerIds));
    }
    if (promotionIds.length) {
      await db
        .delete(couponCodes)
        .where(inArray(couponCodes.promotionId, promotionIds));
      await db.delete(promotions).where(inArray(promotions.id, promotionIds));
    }
    if (locationIds.length) await purgeStock(db, locationIds);
    if (ownerId) {
      await app.get(SessionStore).revokeAll(ownerId);
      await db.delete(users).where(eq(users.id, ownerId));
    }
    if (locationIds.length) {
      await db.delete(locations).where(inArray(locations.id, locationIds));
    }
    const ours = (
      await db
        .select({ id: products.id })
        .from(products)
        .where(like(products.slug, `${TAG}%`))
    ).map((p) => p.id);
    if (ours.length) {
      const variantIds = db
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(inArray(productVariants.productId, ours));
      await db
        .delete(cartItems)
        .where(inArray(cartItems.variantId, variantIds));
      await db.delete(prices).where(inArray(prices.variantId, variantIds));
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ours));
      await db.delete(products).where(inArray(products.id, ours));
    }
    await app.close();
  });

  describe('joining two accounts (IAM-09)', () => {
    /** An account by phone with a session, and the way to join it into another. */
    const phoneAccount = async () => {
      const phone = `+38063${String(randomInt(0, 10_000_000)).padStart(7, '0')}`;
      const { id } = await app.get(CustomersService).signIn({ phone });
      customerIds.push(id);
      const headers = await signIn(id);
      const joinInto = async (into: { id: string; headers: Headers }) =>
        http()
          .post('/customers/me/contacts')
          .set(into.headers)
          .send({
            token: await app
              .get(CustomerLinks)
              .create({ phone }, { addTo: into.id }),
            join: true,
          });
      return { id, headers, cart: cartOf(headers), joinInto };
    };

    it('adds the lines of the other cart and keeps the own store and coupon', async () => {
      const me = await customerWithCart([
        [rose, 2],
        [tulip, 5],
      ]);
      const other = await phoneAccount();
      await other.cart.open({ locationId: OTHER_SHOP }).expect(201);
      await other.cart.set(rose, 4).expect(200);
      await other.cart.set(tulip, 1).expect(200);
      await other.cart.set(vase, 3).expect(200);
      const code = await newCoupon();
      await other.cart.coupon(code).expect(200);

      expect((await other.joinInto(me)).status).toBe(200);
      const { body } = await me.cart.get().expect(200);
      expect(body.id).toBe(me.shown.id);
      expect(body.locationId).toBe(SHOP);
      // The own cart had no coupon, so the other one is taken over.
      expect(body.coupon.code).toBe(code);
      expect(qtyOf(body)).toEqual({ [rose]: 4, [tulip]: 5, [vase]: 3 });
      expect(
        await db.select().from(carts).where(eq(carts.customerId, other.id)),
      ).toHaveLength(0);
    });

    it('takes over the whole cart when there is none, and makes no empty one', async () => {
      const me = await newCustomer();
      const other = await phoneAccount();
      await other.cart.open({ locationId: OTHER_SHOP }).expect(201);
      await other.cart.set(rose, 1).expect(200);
      expect((await other.joinInto(me)).status).toBe(200);
      const { body } = await me.cart.get().expect(200);
      expect(body.locationId).toBe(OTHER_SHOP);
      expect(qtyOf(body)).toEqual({ [rose]: 1 });

      const empty = await newCustomer();
      expect((await (await phoneAccount()).joinInto(empty)).status).toBe(200);
      await empty.cart.get().expect(404);
    });

    it('moves an order that is being placed at the same moment', async () => {
      const me = await newCustomer();
      const other = await phoneAccount();
      await other.cart.open({ locationId: SHOP }).expect(201);
      const shown = (await other.cart.set(rose, 1).expect(200))
        .body as CartBody;

      const [ordered, joined] = await Promise.all([
        other.cart.order(shown),
        other.joinInto(me),
      ]);
      expect(joined.status).toBe(200);
      const placed = await ordersOf(shown.id);
      if (ordered.status === 201) {
        expect(placed.map((o) => o.customerId)).toEqual([me.id]);
      } else {
        // The join came first: the session is over, the cart moved.
        expect(ordered.status).toBe(401);
        expect(placed).toEqual([]);
        expect(qtyOf((await me.cart.get().expect(200)).body)).toEqual({
          [rose]: 1,
        });
      }
    });

    it('moves the placed orders and leaves them unchanged', async () => {
      const me = await newCustomer();
      const other = await phoneAccount();
      await other.cart.open({ locationId: SHOP }).expect(201);
      const shown = (await other.cart.set(tulip, 1).expect(200))
        .body as CartBody;
      await other.cart.order(shown).expect(201);
      const read = async () =>
        (
          await db
            .select({
              customerId: orders.customerId,
              state: orders.state,
              updatedAt: orders.updatedAt,
            })
            .from(orders)
            .where(eq(orders.cartId, shown.id))
        )[0]!;
      const before = await read();
      expect(before.customerId).toBe(other.id);

      expect((await other.joinInto(me)).status).toBe(200);
      expect(await read()).toEqual({ ...before, customerId: me.id });
      const mine = await http().get('/orders/mine').set(me.headers).expect(200);
      expect(mine.body.items).toHaveLength(1);
    });

    // A payment updates its order twice in one transaction; the second update
    // makes PostgreSQL check the foreign key, which needs the customer.
    it.each(['join', 'deletion'])(
      'waits for a payment of an order (%s) instead of a deadlock',
      async (change) => {
        const me = await newCustomer();
        const other = await phoneAccount();
        await other.cart.open({ locationId: SHOP }).expect(201);
        const shown = (await other.cart.set(tulip, 1).expect(200))
          .body as CartBody;
        await other.cart.order(shown).expect(201);
        const [placed] = await ordersOf(shown.id);
        const touch = (tx: Pick<Database, 'update'>) =>
          tx
            .update(orders)
            .set({ updatedAt: new Date() })
            .where(eq(orders.id, placed!.id));

        let changed: Promise<{ status: number }> | undefined;
        await db.transaction(async (tx) => {
          await touch(tx);
          changed =
            change === 'join'
              ? other.joinInto(me)
              : http()
                  .delete('/customers/me')
                  .set(other.headers)
                  .then((response) => response);
          // Long enough for the request to reach its locks.
          await new Promise((resolve) => setTimeout(resolve, 500));
          await touch(tx);
        });
        expect((await changed!).status).toBe(change === 'join' ? 200 : 204);
        const [after] = await ordersOf(shown.id);
        expect(after!.customerId).toBe(change === 'join' ? me.id : null);
      },
    );
  });

  describe('opening and reading', () => {
    it('is one cart for every session of the customer', async () => {
      const me = await newCustomer();
      await me.cart.get().expect(404);

      const opened = await me.cart.open({ locationId: SHOP }).expect(201);
      expect(opened.body).toMatchObject({
        token: null,
        cart: { locationId: SHOP, items: [] },
      });
      await me.cart.set(rose, 2).expect(200);

      const phone = cartOf(await signIn(me.id));
      const seen = await phone.get().expect(200);
      expect(seen.body.id).toBe(opened.body.cart.id);
      expect(qtyOf(seen.body)).toEqual({ [rose]: 2 });
      // Opening again keeps the lines and, without a store given, the store.
      const again = await phone.open().expect(201);
      expect(again.body.cart).toMatchObject({
        id: seen.body.id,
        locationId: SHOP,
      });
      expect(qtyOf(again.body.cart)).toEqual({ [rose]: 2 });

      await phone.set(tulip, 1).expect(200);
      expect(qtyOf((await me.cart.get().expect(200)).body)).toEqual({
        [rose]: 2,
        [tulip]: 1,
      });
    });

    it('creates one cart when two devices open it at once', async () => {
      const me = await newCustomer();

      const answers = await Promise.all(
        Array.from({ length: 5 }, () => me.cart.open()),
      );
      expect(answers.map((a) => a.status)).toEqual(Array(5).fill(201));
      expect(new Set(answers.map((a) => a.body.cart.id)).size).toBe(1);
    });

    it('survives a sign-out and is there after the next sign-in', async () => {
      const me = await customerWithCart([[rose, 3]]);
      await http().post('/customer-auth/logout').set(me.headers).expect(204);
      await me.cart.get().expect(401);

      const back = cartOf(await signIn(me.id));
      expect(qtyOf((await back.get().expect(200)).body)).toEqual({ [rose]: 3 });
    });

    it('is closed to other customers, and an ended session is never a guest', async () => {
      const me = await customerWithCart([[rose, 1]]);
      const other = await newCustomer();
      await other.cart.get().expect(404);
      await other.cart.set(rose, 1).expect(404);

      const ended = cartOf({ 'X-Customer-Token': UNKNOWN_TOKEN });
      await ended.get().expect(401);
      await ended.open().expect(401);
      await ended.set(rose, 1).expect(401);
      await ended.order(me.shown).expect(401);
      await ended.merge(UNKNOWN_TOKEN).expect(401);
      // A cart token decides alone: with it the session does not matter.
      const token = await guestCart([[tulip, 1]]);
      const both = cartOf({ ...me.headers, 'X-Cart-Token': token });
      expect(qtyOf((await both.get().expect(200)).body)).toEqual({
        [tulip]: 1,
      });
    });

    it('does not come back with its old lines after it expired', async () => {
      const me = await customerWithCart([[rose, 1]]);
      await db
        .update(carts)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(carts.id, me.shown.id));

      await me.cart.get().expect(404);
      const { body } = await me.cart.open().expect(201);
      expect(body.cart.id).not.toBe(me.shown.id);
      expect(body.cart).toMatchObject({ items: [], locationId: null });
    });

    it('is deleted by the cleanup like any expired cart', async () => {
      const me = await customerWithCart([[rose, 1]]);
      await db
        .update(carts)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(carts.id, me.shown.id));
      await app.get(CartCleanup).deleteExpired(new Date());

      expect(
        await db.select().from(carts).where(eq(carts.id, me.shown.id)),
      ).toEqual([]);
    });
  });

  describe('merging a guest cart', () => {
    it('keeps the larger quantity, takes the guest store and deletes the guest cart', async () => {
      const me = await customerWithCart([
        [rose, 2],
        [tulip, 5],
      ]);
      const token = await guestCart(
        [
          [rose, 4],
          [tulip, 1],
          [vase, 1],
        ],
        OTHER_SHOP,
      );

      const { body } = await me.cart.merge(token).expect(200);
      expect(body.id).toBe(me.shown.id);
      expect(body.locationId).toBe(OTHER_SHOP);
      expect(qtyOf(body)).toEqual({ [rose]: 4, [tulip]: 5, [vase]: 1 });
      await cartOf({ 'X-Cart-Token': token }).get().expect(404);

      // Repeating it (a lost answer) changes nothing, not even later writes.
      await me.cart.set(rose, 1).expect(200);
      const again = await me.cart.merge(token).expect(200);
      expect(qtyOf(again.body)).toEqual({ [rose]: 1, [tulip]: 5, [vase]: 1 });
    });

    it('opens the cart of a customer who has none and keeps the store when the guest chose none', async () => {
      const fresh = await newCustomer();
      const first = await fresh.cart
        .merge(await guestCart([[rose, 2]]))
        .expect(200);
      expect(first.body).toMatchObject({ locationId: null });
      expect(qtyOf(first.body)).toEqual({ [rose]: 2 });

      await fresh.cart.location(SHOP).expect(200);
      const second = await fresh.cart
        .merge(await guestCart([[tulip, 1]]))
        .expect(200);
      expect(second.body.locationId).toBe(SHOP);
      expect(qtyOf(second.body)).toEqual({ [rose]: 2, [tulip]: 1 });
    });

    it('adds nothing from an unknown or expired guest cart', async () => {
      const me = await customerWithCart([[rose, 2]]);
      const expired = await guestCart([[tulip, 1]]);
      await db
        .update(carts)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(carts.tokenHash, hashCartToken(expired)));

      for (const token of [UNKNOWN_TOKEN, expired]) {
        const { body } = await me.cart.merge(token).expect(200);
        expect(qtyOf(body)).toEqual({ [rose]: 2 });
      }
      await me.cart.merge('short').expect(400);
      await http().post('/cart/merge').set(me.headers).expect(400);
    });

    it('keeps every line beyond the limit, which only refuses a new one', async () => {
      const me = await customerWithCart([[rose, 1]]);
      const token = await guestCart([
        [tulip, 1],
        [vase, 1],
      ]);
      await me.cart.merge(token).expect(200);
      const repo = app.get<CartRepository>(CART_REPOSITORY);
      const expiry = new Date(Date.now() + 60_000);

      // As if the limit were two: the merged cart holds three already.
      const set = (variantId: string) =>
        repo.setItem(me.shown.id, { variantId, qty: 7 }, expiry, 2);
      expect(await set(vase)).toBe('ok');
      expect(await set(await newVariant())).toBe('too_many_lines');
    });

    it('merges once when two requests bring the same guest cart, and all of two carts', async () => {
      const me = await newCustomer();
      const [a, b] = [
        await guestCart([[rose, 2]]),
        await guestCart([[vase, 1]]),
      ];

      const answers = await Promise.all(
        [a, a, b, b, a].map((token) => me.cart.merge(token)),
      );
      expect(answers.map((r) => r.status)).toEqual(Array(5).fill(200));
      expect(qtyOf((await me.cart.get().expect(200)).body)).toEqual({
        [rose]: 2,
        [vase]: 1,
      });
    });

    it("takes the guest's coupon, or keeps the account's when the guest has none", async () => {
      const [older, newer] = [await newCoupon(), await newCoupon()];
      const me = await customerWithCart([[rose, 1]]);
      await me.cart.coupon(older).expect(200);

      const plain = await guestCart([[tulip, 1]]);
      const kept = await me.cart.merge(plain).expect(200);
      expect(kept.body.coupon.code).toBe(older);

      const withCoupon = await guestCart([[vase, 1]], SHOP);
      await cartOf({ 'X-Cart-Token': withCoupon }).coupon(newer).expect(200);
      const taken = await me.cart.merge(withCoupon).expect(200);
      expect(taken.body.coupon).toMatchObject({
        code: newer,
        status: 'applied',
      });
    });

    it('loses no line written while it runs', async () => {
      for (let round = 0; round < 5; round++) {
        const me = await customerWithCart([[rose, 1]]);
        const token = await guestCart([[rose, 2]]);
        const guest = cartOf({ 'X-Cart-Token': token });

        const [merge, own, late] = await Promise.all([
          me.cart.merge(token),
          me.cart.set(tulip, 3),
          guest.set(vase, 4),
        ]);
        expect(merge.status).toBe(200);
        expect(own.status).toBe(200);
        // 404: the guest cart was merged before the line, or before the answer.
        expect([200, 404]).toContain(late.status);
        const now = qtyOf((await me.cart.get().expect(200)).body);
        expect(now).toMatchObject({ [rose]: 2, [tulip]: 3 });
        if (late.status === 200) expect(now[vase]).toBe(4);
      }
    });

    it('and an order of the same guest cart at once have one outcome', async () => {
      for (let round = 0; round < 5; round++) {
        const me = await newCustomer();
        const token = await guestCart([[rose, 2]], SHOP);
        const both = cartOf({ ...me.headers, 'X-Cart-Token': token });

        const [order, merge] = await Promise.all([
          both.order(),
          me.cart.merge(token),
        ]);
        expect(merge.status).toBe(200);
        expect([201, 404]).toContain(order.status);
        // Either the order has the lines or the account's cart, never both.
        expect(qtyOf((await me.cart.get().expect(200)).body)).toEqual(
          order.status === 201 ? {} : { [rose]: 2 },
        );
      }
    });
  });

  describe('ordering', () => {
    it('makes one order of the cart from two devices, also at once', async () => {
      const me = await customerWithCart([[rose, 2]]);
      const phone = cartOf(await signIn(me.id));

      const [a, b] = await Promise.all([
        me.cart.order(me.shown),
        phone.order(me.shown),
      ]);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(b.body.order.number).toBe(a.body.order.number);
      expect(b.body.token).toBe(a.body.token);
      // A late retry gets the same order too.
      const late = await phone.order(me.shown).expect(201);
      expect(late.body.order.number).toBe(a.body.order.number);

      expect(await ordersOf(me.shown.id)).toEqual([
        expect.objectContaining({ customerId: me.id, cartTokenHash: null }),
      ]);
      await me.cart.get().expect(404);
    });

    it('does not order the next cart by a retry of the last order', async () => {
      const me = await customerWithCart([[rose, 1]]);
      const placed = await me.cart.order(me.shown).expect(201);
      await me.cart.open({ locationId: SHOP }).expect(201);
      await me.cart.set(tulip, 1).expect(200);

      const retry = await me.cart.order(me.shown).expect(201);
      expect(retry.body.order.number).toBe(placed.body.order.number);
      expect(qtyOf((await me.cart.get().expect(200)).body)).toEqual({
        [tulip]: 1,
      });
    });

    it('refuses a cart changed on another device or by a price, and takes it once shown', async () => {
      const me = await customerWithCart([[rose, 1]]);
      const phone = cartOf(await signIn(me.id));
      await phone.set(rose, 3).expect(200);

      const refused = await me.cart.order(me.shown).expect(409);
      expect(refused.body).toMatchObject({
        statusCode: 409,
        code: 'CART_CHANGED',
      });
      expect(await ordersOf(me.shown.id)).toEqual([]);

      const own = await newVariant();
      const shown = (await me.cart.set(own, 1).expect(200)).body as CartBody;
      await db
        .update(prices)
        .set({ amount: 15_000n })
        .where(eq(prices.variantId, own));
      expect((await me.cart.order(shown).expect(409)).body.code).toBe(
        'CART_CHANGED',
      );

      const now = (await me.cart.get().expect(200)).body as CartBody;
      const placed = await me.cart.order(now).expect(201);
      expect(placed.body.order.total).toBe(now.total);
    });

    it('needs `cart` for an account and checks it for a guest who sends it', async () => {
      const me = await customerWithCart([[rose, 1]]);
      await me.cart.order().expect(400);
      await me.cart.order({ id: 'x', revision: 'y' }).expect(400);

      const token = await guestCart([[rose, 1]], SHOP);
      const guest = cartOf({ 'X-Cart-Token': token });
      const shown = (await guest.get().expect(200)).body as CartBody;
      await guest.set(rose, 2).expect(200);
      expect((await guest.order(shown).expect(409)).body.code).toBe(
        'CART_CHANGED',
      );
      await guest.order().expect(201);
    });

    it('does not order a new cart when the one shown has expired', async () => {
      const me = await customerWithCart([[rose, 1]]);
      await db
        .update(carts)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(carts.id, me.shown.id));
      const { body } = await me.cart.open({ locationId: SHOP }).expect(201);
      await me.cart.set(rose, 1).expect(200);

      await me.cart.order(me.shown).expect(404);
      expect(await ordersOf(me.shown.id)).toEqual([]);
      expect(await ordersOf(body.cart.id)).toEqual([]);
    });

    it('never gives the order of a cart to another customer', async () => {
      const me = await customerWithCart([[rose, 1]]);
      await me.cart.order(me.shown).expect(201);

      const other = await newCustomer();
      await other.cart.order(me.shown).expect(404);
    });
  });

  describe('deleting the account', () => {
    it('deletes the cart with it', async () => {
      const me = await customerWithCart([[rose, 1]]);
      await http().delete('/customers/me').set(me.headers).expect(204);

      expect(
        await db.select().from(carts).where(eq(carts.id, me.shown.id)),
      ).toEqual([]);
      await me.cart.get().expect(401);
    });

    it('does not deadlock with an order, a merge or a write at the same moment', async () => {
      for (let round = 0; round < 6; round++) {
        const me = await customerWithCart([[rose, 1]]);
        const token = await guestCart([[tulip, 1]]);

        const [deleted, order, merge, open, write] = await Promise.all([
          http().delete('/customers/me').set(me.headers),
          me.cart.order(me.shown),
          me.cart.merge(token),
          me.cart.open(),
          me.cart.set(rose, 2),
        ]);
        expect(deleted.status).toBe(204);
        // Each one either came first or found the account or the cart gone.
        expect([201, 401, 404, 409]).toContain(order.status);
        expect([200, 401, 404]).toContain(merge.status);
        expect([201, 401, 404]).toContain(open.status);
        expect([200, 401, 404]).toContain(write.status);
        expect(
          await db.select().from(carts).where(eq(carts.customerId, me.id)),
        ).toEqual([]);
      }
    });
  });
});
