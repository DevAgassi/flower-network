// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { desc, eq, inArray, like } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { cartItems, carts } from '../src/cart/cart.schema.js';
import { hashCartToken } from '../src/cart/cart.service.js';
import {
  prices,
  products,
  productVariants,
} from '../src/catalog/catalog.schema.js';
import { linkKey } from '../src/customers/customer-links.js';
import {
  MAX_LINKS_PER_EMAIL,
  sendEmailKey,
} from '../src/customers/customer-auth-limiter.js';
import { CustomerSessionStore } from '../src/customers/customer-session.store.js';
import { customers } from '../src/customers/customers.schema.js';
import { CustomersService } from '../src/customers/customers.service.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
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
import { notifications } from '../src/notifications/notifications.schema.js';
import { payments } from '../src/payments/payments.schema.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import {
  orderAdjustments,
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import { REDIS } from '../src/redis/redis.module.js';
import { SettingsService } from '../src/settings/settings.service.js';
import { withPayment } from './payment-helpers.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** Every email, slug and location name made here starts with the run's tag. */
const TAG = `e2ecust${randomUUID().slice(0, 8)}`;
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

describe('Customer accounts (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let redis: Redis;
  let SHOP: string;
  let ownerToken: string;
  let ownerId: string;
  let counter = 0;
  const cartTokens: string[] = [];
  const emails = new Set<string>();
  const customerIds = new Set<string>();

  const http = () => request(app.getHttpServer());
  const unique = () => `${TAG}-${++counter}`;
  const newEmail = () => {
    const email = `${unique()}@example.com`;
    emails.add(email);
    return email;
  };

  const requestLink = (email: string, extra: object = {}) =>
    http()
      .post('/customer-auth/link')
      .send({ email, ...extra });

  /** The newest link mailed to `email`, read from the queued notification. */
  const mailedLink = async (email: string) => {
    const [row] = await db
      .select()
      .from(notifications)
      .where(eq(notifications.recipient, email))
      .orderBy(desc(notifications.id))
      .limit(1);
    expect(row?.template).toBe('customer.sign_in_link');
    const { url } = row!.variables as { url: string };
    return { url, token: url.split('#')[1]! };
  };

  const verify = (token: string) =>
    http().post('/customer-auth/verify').send({ token });

  /** Signs `email` in; returns its token and customer id. */
  const signIn = async (email: string) => {
    await requestLink(email).expect(202);
    const { body } = await verify((await mailedLink(email)).token).expect(201);
    customerIds.add(body.customer.id);
    return { token: body.token as string, id: body.customer.id as string };
  };

  const asCustomer = (token: string) => ({
    get: (url: string) => http().get(url).set('X-Customer-Token', token),
    patch: (url: string, body: object) =>
      http().patch(url).set('X-Customer-Token', token).send(body),
    post: (url: string) => http().post(url).set('X-Customer-Token', token),
    delete: (url: string) => http().delete(url).set('X-Customer-Token', token),
  });

  const newVariant = async () => {
    const id = unique();
    const { body } = await http()
      .post('/products')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: `Flower ${id}`, slug: id, sku: id, price: '12000' })
      .expect(201);
    await http()
      .patch(`/products/${body.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'active' })
      .expect(200);
    const variantId = body.variants[0].id as string;
    await receiveStock(db, app.get(StockLedger), SHOP, variantId, 50);
    return variantId;
  };

  /** Places a one-line pickup order; `customerToken` is optional. */
  const placeOrder = async (
    variantId: string,
    contactEmail: string | undefined,
    customerToken?: string,
    phone = '+380 44 000 00 00',
  ) => {
    const cart = await http().post('/cart').send({ locationId: SHOP });
    const cartToken = cart.body.token as string;
    cartTokens.push(cartToken);
    await http()
      .put(`/cart/items/${variantId}`)
      .set('X-Cart-Token', cartToken)
      .send({ qty: 1 })
      .expect(200);
    const req = http().post('/orders').set('X-Cart-Token', cartToken);
    if (customerToken) req.set('X-Customer-Token', customerToken);
    const res = await req.send(
      withPayment({
        contact: {
          name: 'Olena Test',
          phone,
          ...(contactEmail ? { email: contactEmail } : {}),
        },
        shipment: { method: 'pickup' },
      }),
    );
    expect(res.status).toBe(201);
    return {
      number: res.body.order.number as string,
      token: res.body.token as string,
    };
  };

  const customerIdOf = async (number: string) => {
    const [row] = await db
      .select({ customerId: orders.customerId })
      .from(orders)
      .where(eq(orders.number, number));
    return row!.customerId;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    redis = app.get(REDIS);

    SHOP = (
      await app.get(LocationsService).create({
        name: `${TAG} shop`,
        kind: 'store',
        address: 'Test street 1',
        latitude: 50.45,
        longitude: 30.52,
        hours: [],
      })
    ).id;
    const owner = await app.get(UsersService).create({
      email: `${TAG}-owner@example.com`,
      name: 'E2E owner',
      password: randomUUID(),
      role: 'owner',
      locationIds: [],
    });
    ownerId = owner.id;
    ownerToken = (await app.get(SessionStore).create(owner.id)).token;
  });

  afterAll(async () => {
    if (!app) return;
    const ours = SHOP
      ? (
          await db
            .select({ id: orders.id })
            .from(orders)
            .where(eq(orders.locationId, SHOP))
        ).map((o) => o.id)
      : [];
    if (ours.length) {
      await db
        .delete(orderAdjustments)
        .where(inArray(orderAdjustments.orderId, ours));
      await db.delete(orderItems).where(inArray(orderItems.orderId, ours));
      const ourShipments = (
        await db
          .select({ id: shipments.id })
          .from(shipments)
          .where(inArray(shipments.orderId, ours))
      ).map((s) => s.id);
      if (ourShipments.length) {
        await db
          .delete(shippingRates)
          .where(inArray(shippingRates.shipmentId, ourShipments));
      }
      await db
        .delete(fiscalDocuments)
        .where(inArray(fiscalDocuments.orderId, ours));
      await db.delete(payments).where(inArray(payments.orderId, ours));
      await db.delete(shipments).where(inArray(shipments.orderId, ours));
      // The orders' notifications go with them (ON DELETE CASCADE).
      await db.delete(orders).where(inArray(orders.id, ours));
    }
    if (emails.size) {
      await db
        .delete(notifications)
        .where(inArray(notifications.recipient, [...emails]));
      await db.delete(customers).where(inArray(customers.email, [...emails]));
      await redis.del(...[...emails].flatMap((e) => [sendEmailKey(e)]));
    }
    for (const id of customerIds) {
      await app.get(CustomerSessionStore).revokeAll(id);
    }
    if (cartTokens.length) {
      await db
        .delete(carts)
        .where(inArray(carts.tokenHash, cartTokens.map(hashCartToken)));
    }
    if (SHOP) await purgeStock(db, [SHOP]);
    const ourProducts = await db
      .select({ id: products.id })
      .from(products)
      .where(like(products.slug, `${TAG}%`));
    if (ourProducts.length) {
      const ids = ourProducts.map((p) => p.id);
      const variantIds = (
        await db
          .select({ id: productVariants.id })
          .from(productVariants)
          .where(inArray(productVariants.productId, ids))
      ).map((v) => v.id);
      if (variantIds.length) {
        await db
          .delete(cartItems)
          .where(inArray(cartItems.variantId, variantIds));
        await db.delete(prices).where(inArray(prices.variantId, variantIds));
      }
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ids));
      await db.delete(products).where(inArray(products.id, ids));
    }
    if (ownerId) {
      await app.get(SessionStore).revokeAll(ownerId);
      await db.delete(users).where(eq(users.id, ownerId));
    }
    if (SHOP) await db.delete(locations).where(eq(locations.id, SHOP));
    await app.close();
  });

  describe('sign-in', () => {
    it('a link signs in and creates the account; the same email signs in to the same account', async () => {
      const email = newEmail();
      const res = await requestLink(email).expect(202);
      expect(res.body).toEqual({});

      const [row] = await db
        .select()
        .from(notifications)
        .where(eq(notifications.recipient, email));
      expect(row).toMatchObject({
        template: 'customer.sign_in_link',
        status: 'pending',
        orderId: null,
      });
      // In the language of the network: a seeded database has one set.
      const { defaultLocale } = await app.get(SettingsService).get();
      expect(row!.variables).toEqual({
        url: expect.stringMatching(
          new RegExp(
            `/${defaultLocale ?? 'en'}/account/sign-in/confirm#[A-Za-z0-9_-]{43}$`,
          ),
        ),
        minutes: 15,
      });

      const { body } = await verify((await mailedLink(email)).token).expect(
        201,
      );
      customerIds.add(body.customer.id);
      expect(body.token).toMatch(TOKEN_FORMAT);
      expect(body.returnTo).toBeUndefined();
      expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(
        Date.now() + 29 * 24 * 3600 * 1000,
      );
      expect(body.customer).toEqual({
        id: expect.any(String),
        email,
        verifiedPhone: null,
        name: null,
        phone: null,
        locale: null,
      });
      const [stored] = await db
        .select()
        .from(customers)
        .where(eq(customers.email, email));
      expect(stored!.lastLoginAt).not.toBeNull();

      const me = await asCustomer(body.token).get('/customers/me').expect(200);
      expect(me.body).toEqual(body.customer);

      // Later, another sign-in (the email in capitals, as typed on a phone).
      await requestLink(email.toUpperCase()).expect(202);
      const again = await verify((await mailedLink(email)).token).expect(201);
      expect(again.body.customer.id).toBe(body.customer.id);
      expect(again.body.token).not.toBe(body.token);
      // The first session is still valid: two devices.
      await asCustomer(body.token).get('/customers/me').expect(200);
    });

    it('answers the same 202 for an unknown and a known email', async () => {
      const known = newEmail();
      await signIn(known);
      const a = await requestLink(known);
      const b = await requestLink(newEmail());
      expect([a.status, b.status]).toEqual([202, 202]);
      expect(a.body).toEqual(b.body);
    });

    it('mails in the requested locale, and rejects an unsupported one', async () => {
      const email = newEmail();
      await requestLink(email, { locale: 'uk' }).expect(202);
      const [row] = await db
        .select()
        .from(notifications)
        .where(eq(notifications.recipient, email));
      expect(row!.locale).toBe('uk');
      expect((row!.variables as { url: string }).url).toContain(
        '/uk/account/sign-in/confirm#',
      );

      await requestLink(newEmail(), { locale: 'xx' }).expect(400);
      await requestLink('not-an-email').expect(400);
    });

    it('stores only a hash of the token in Redis, with a 15-minute TTL', async () => {
      const email = newEmail();
      await requestLink(email).expect(202);
      const { token } = await mailedLink(email);
      const key = linkKey(token);
      expect(key).not.toContain(token);
      expect(key).not.toContain(email.split('@')[0]);
      expect(await redis.get(`customer-link:${token}`)).toBeNull();
      expect(await redis.ttl(key)).toBeGreaterThan(890);
      expect(await redis.ttl(key)).toBeLessThanOrEqual(900);
      expect(await redis.get(key)).not.toContain(token);
    });

    it('a link works once; unknown and expired tokens give the same 401', async () => {
      const email = newEmail();
      await requestLink(email).expect(202);
      const { token } = await mailedLink(email);
      await verify(token).expect(201);
      const used = await verify(token).expect(401);
      expect(used.body.message).toBe('Invalid or expired link');

      const expired = newEmail();
      await requestLink(expired).expect(202);
      const expiredLink = await mailedLink(expired);
      await redis.del(linkKey(expiredLink.token)); // what the 15-minute TTL does
      const a = await verify(expiredLink.token).expect(401);
      expect(a.body).toEqual(used.body);

      const unknown = await verify('A'.repeat(43)).expect(401);
      expect(unknown.body).toEqual(used.body);
    });

    it('a malformed token is a validation error', async () => {
      await verify('short').expect(400);
      await verify('!'.repeat(43)).expect(400);
      await http().post('/customer-auth/verify').send({}).expect(400);
    });

    it('an earlier link still works after a newer one was requested', async () => {
      const email = newEmail();
      await requestLink(email).expect(202);
      const first = await mailedLink(email);
      await requestLink(email).expect(202);
      const second = await mailedLink(email);
      expect(second.token).not.toBe(first.token);

      const a = await verify(first.token).expect(201);
      customerIds.add(a.body.customer.id);
      const b = await verify(second.token).expect(201);
      expect(b.body.customer.id).toBe(a.body.customer.id);
    });

    it('returnTo round-trips through the link', async () => {
      const email = newEmail();
      await requestLink(email, { returnTo: '/uk/checkout?x=1#a' }).expect(202);
      const { body } = await verify((await mailedLink(email)).token).expect(
        201,
      );
      customerIds.add(body.customer.id);
      expect(body.returnTo).toBe('/uk/checkout?x=1#a');
    });

    it('rejects a returnTo that is not a same-site path', async () => {
      for (const returnTo of [
        '//evil.example',
        'https://x',
        'checkout',
        '/a\\b',
        '/a\nb',
        `/${'a'.repeat(2000)}`,
      ]) {
        await requestLink(newEmail(), { returnTo }).expect(400);
      }
    });

    it('limits links to 3 per email in the window', async () => {
      const email = newEmail();
      for (let i = 0; i < MAX_LINKS_PER_EMAIL; i++) {
        await requestLink(email).expect(202);
      }
      await requestLink(email).expect(429);
      await requestLink(newEmail()).expect(202);
    });

    it('when the email limit answers 429, a link sent earlier still signs in', async () => {
      const email = newEmail();
      await requestLink(email).expect(202);
      const { token } = await mailedLink(email);
      for (let i = 1; i < MAX_LINKS_PER_EMAIL; i++) {
        await requestLink(email).expect(202);
      }
      await requestLink(email).expect(429);
      // A stranger kept asking; the owner's link is still valid.
      const { body } = await verify(token).expect(201);
      customerIds.add(body.customer.id);
      expect(body.customer.email).toBe(email);
    });
  });

  describe('tokens', () => {
    it('rejects a staff token on customer routes and a customer token on staff routes', async () => {
      const { token } = await signIn(newEmail());

      for (const url of ['/customers/me', '/orders/mine']) {
        await http()
          .get(url)
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(401);
        await http().get(url).expect(401);
        // A staff token in the customer header is no customer session.
        await http().get(url).set('X-Customer-Token', ownerToken).expect(401);
        await http().get(url).set('X-Customer-Token', 'short').expect(401);
      }
      // The customer token is no bearer token, and no header opens staff routes.
      await http()
        .get('/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      await http().get('/auth/me').set('X-Customer-Token', token).expect(401);
      await http()
        .get('/staff')
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      // The customer's own header works.
      await asCustomer(token).get('/customers/me').expect(200);
    });

    it('logout ends the session', async () => {
      const { token } = await signIn(newEmail());
      const other = await signIn(newEmail());
      await asCustomer(token).post('/customer-auth/logout').expect(204);
      await asCustomer(token).get('/customers/me').expect(401);
      await asCustomer(other.token).get('/customers/me').expect(200);
      await http().post('/customer-auth/logout').expect(401);
    });
  });

  describe('profile', () => {
    it('updates name, phone and locale, validates them, and clears with null', async () => {
      const { token } = await signIn(newEmail());
      const me = asCustomer(token);

      const { body } = await me
        .patch('/customers/me', {
          name: '  Olena K  ',
          phone: '+380 44 123 45 67',
          locale: 'UK',
        })
        .expect(200);
      expect(body).toMatchObject({
        name: 'Olena K',
        phone: '+380 44 123 45 67',
        locale: 'uk',
      });

      // Partial: the rest stays.
      await me.patch('/customers/me', { name: 'Olena' }).expect(200);
      expect((await me.get('/customers/me')).body).toMatchObject({
        name: 'Olena',
        phone: '+380 44 123 45 67',
        locale: 'uk',
      });

      await me.patch('/customers/me', { phone: 'call me' }).expect(400);
      await me.patch('/customers/me', { locale: 'xx' }).expect(400);
      await me.patch('/customers/me', { name: 'x'.repeat(201) }).expect(400);
      await me.patch('/customers/me', { name: '' }).expect(400);
      // The email cannot be changed through the profile.
      const unchanged = await me
        .patch('/customers/me', { email: 'someone@else.com' })
        .expect(200);
      expect(unchanged.body.email).not.toBe('someone@else.com');

      const cleared = await me
        .patch('/customers/me', { name: null, phone: null, locale: null })
        .expect(200);
      expect(cleared.body).toMatchObject({
        name: null,
        phone: null,
        locale: null,
      });
      await http()
        .patch('/customers/me')
        .send({ name: 'No token' })
        .expect(401);
    });
  });

  describe('orders', () => {
    it('an order placed with the token has customer_id; a stale token places a guest order', async () => {
      const variantId = await newVariant();
      const email = newEmail();
      const { token, id } = await signIn(email);

      const linked = await placeOrder(variantId, email, token);
      expect(await customerIdOf(linked.number)).toBe(id);

      const noToken = await placeOrder(variantId, email);
      expect(await customerIdOf(noToken.number)).toBeNull();

      const bogus = await placeOrder(variantId, email, 'z'.repeat(43));
      expect(await customerIdOf(bogus.number)).toBeNull();
      const malformed = await placeOrder(variantId, email, 'nope');
      expect(await customerIdOf(malformed.number)).toBeNull();

      await asCustomer(token).post('/customer-auth/logout').expect(204);
      const afterLogout = await placeOrder(variantId, email, token);
      expect(await customerIdOf(afterLogout.number)).toBeNull();
    });

    it("lists the customer's orders and earlier guest orders of the email, never another customer's", async () => {
      const variantId = await newVariant();
      const emailA = newEmail();
      const emailB = newEmail();

      // A guest order before the account exists, the email in other case.
      const earlyGuest = await placeOrder(variantId, emailA.toUpperCase());
      const a = await signIn(emailA);
      const b = await signIn(emailB);
      const ownA = await placeOrder(variantId, emailA, a.token);
      // Signed in as A but with another contact email: still A's order.
      const ownOtherContact = await placeOrder(
        variantId,
        'friend@example.com',
        a.token,
      );
      const ownB = await placeOrder(variantId, emailB, b.token);
      const guestB = await placeOrder(variantId, emailB);
      const guestStranger = await placeOrder(variantId, newEmail());
      const guestNoEmail = await placeOrder(variantId, undefined);

      const mineA = await asCustomer(a.token).get('/orders/mine').expect(200);
      expect(mineA.body.nextCursor).toBeNull();
      const numbersA = mineA.body.items.map(
        (o: { number: string }) => o.number,
      );
      // Newest first.
      expect(numbersA).toEqual([
        ownOtherContact.number,
        ownA.number,
        earlyGuest.number,
      ]);
      expect(mineA.body.items[0]).toEqual({
        number: ownOtherContact.number,
        token: ownOtherContact.token,
        state: 'confirmed',
        paymentState: 'pending',
        method: 'pickup',
        locationId: SHOP,
        total: '12000',
        placedAt: expect.any(String),
      });

      const mineB = await asCustomer(b.token).get('/orders/mine').expect(200);
      expect(mineB.body.items.map((o: { number: string }) => o.number)).toEqual(
        [guestB.number, ownB.number],
      );
      const all = [
        ...numbersA,
        ...mineB.body.items.map((o: { number: string }) => o.number),
      ];
      expect(all).not.toContain(guestStranger.number);
      expect(all).not.toContain(guestNoEmail.number);

      // The token of an item opens the status page.
      await http()
        .get('/orders/guest')
        .set('X-Order-Token', mineA.body.items[2].token)
        .expect(200);

      // Cursor pagination.
      const first = await asCustomer(a.token)
        .get('/orders/mine?limit=2')
        .expect(200);
      expect(first.body.items).toHaveLength(2);
      expect(first.body.nextCursor).toEqual(expect.any(String));
      const second = await asCustomer(a.token)
        .get(`/orders/mine?limit=2&cursor=${first.body.nextCursor}`)
        .expect(200);
      expect(
        second.body.items.map((o: { number: string }) => o.number),
      ).toEqual([earlyGuest.number]);
      expect(second.body.nextCursor).toBeNull();
      await asCustomer(a.token).get('/orders/mine?limit=0').expect(400);
    });
  });

  describe('orders of an account that signs in by phone (IAM-05)', () => {
    /** An account with a session; `email` as in a link sent by email. */
    const signedIn = async (login: { email: string } | { phone: string }) => {
      const { id } = await app.get(CustomersService).signIn(login);
      customerIds.add(id);
      const { token } = await app
        .get(CustomerSessionStore)
        .create(id, 'email' in login ? 'email' : 'phone');
      return { id, token };
    };
    const numbersOf = async (token: string) => {
      const { body } = await asCustomer(token).get('/orders/mine').expect(200);
      return body.items.map((o: { number: string }) => o.number) as string[];
    };

    it('lists guest orders with the verified phone, never by the phone of the profile', async () => {
      const variantId = await newVariant();
      const digits = String(randomInt(0, 10_000_000)).padStart(7, '0');
      const phone = `+38067${digits}`;

      const typed = await placeOrder(
        variantId,
        undefined,
        undefined,
        `067 ${digits.slice(0, 3)}-${digits.slice(3)}`,
      );
      const other = await placeOrder(variantId, undefined);
      // The buyer left an email: the order is theirs, not of the phone, which
      // may be mistyped. The owner of the number must not see it below.
      const mailbox = newEmail();
      const withEmail = await placeOrder(variantId, mailbox, undefined, phone);
      const buyer = await signedIn({ email: mailbox });
      expect(await numbersOf(buyer.token)).toEqual([withEmail.number]);
      const owner = await signedIn({ phone });
      const stranger = await signedIn({ email: newEmail() });
      try {
        // Placed by another account for this number: stays with that account.
        const strangers = await placeOrder(
          variantId,
          undefined,
          stranger.token,
          phone,
        );
        const own = await placeOrder(variantId, undefined, owner.token);
        await asCustomer(stranger.token)
          .patch('/customers/me', { phone })
          .expect(200);

        expect(await numbersOf(owner.token)).toEqual([
          own.number,
          typed.number,
        ]);
        expect(await numbersOf(stranger.token)).toEqual([strangers.number]);

        // Staff see the same set.
        const staff = await http()
          .get(`/orders?customerId=${owner.id}`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(200);
        const seen = staff.body.items.map((o: { number: string }) => o.number);
        expect(seen).toEqual([own.number, typed.number]);
        expect(seen).not.toContain(other.number);
      } finally {
        await db.delete(customers).where(eq(customers.id, owner.id));
      }
    });
  });

  describe('account deletion', () => {
    it('ends the sessions and keeps the orders as guest orders', async () => {
      const variantId = await newVariant();
      const email = newEmail();
      const { token, id } = await signIn(email);
      const second = await signIn(email);
      const order = await placeOrder(variantId, email, token);
      expect(await customerIdOf(order.number)).toBe(id);

      await asCustomer(token).delete('/customers/me').expect(204);

      await asCustomer(token).get('/customers/me').expect(401);
      await asCustomer(second.token).get('/customers/me').expect(401);
      await asCustomer(second.token).get('/orders/mine').expect(401);
      expect(await redis.smembers(`customer-sessions:${id}`)).toEqual([]);
      const gone = await db
        .select()
        .from(customers)
        .where(eq(customers.id, id));
      expect(gone).toEqual([]);

      // The order stays: a guest order, still reachable by its link.
      expect(await customerIdOf(order.number)).toBeNull();
      const view = await http()
        .get('/orders/guest')
        .set('X-Order-Token', order.token)
        .expect(200);
      expect(view.body.number).toBe(order.number);

      // Signing in again with the email is a new, empty account that
      // finds the old guest order by its email.
      const again = await signIn(email);
      expect(again.id).not.toBe(id);
      const mine = await asCustomer(again.token)
        .get('/orders/mine')
        .expect(200);
      expect(mine.body.items.map((o: { number: string }) => o.number)).toEqual([
        order.number,
      ]);
    });
  });
});
