// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomBytes, randomUUID } from 'node:crypto';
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
import { sendEmailKey } from '../src/customers/customer-auth-limiter.js';
import { CustomerSessionStore } from '../src/customers/customer-session.store.js';
import { customers } from '../src/customers/customers.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import {
  shipments,
  shippingRates,
} from '../src/fulfillment/fulfillment.schema.js';
import { users } from '../src/identity/identity.schema.js';
import { permissionsOf } from '../src/identity/permissions.js';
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
import { withPayment } from './payment-helpers.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** Every email, slug, name and location made here carries the run's tag. */
// Letters only: a digit in the tag (part of every email) could match the
// digit searches below by email instead of by phone.
const TAG = `e2ecstaff${Array.from(randomBytes(8), (b) => String.fromCharCode(97 + (b % 26))).join('')}`;

describe('Staff read of customers (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let redis: Redis;
  let SHOP: string;
  let OTHER_SHOP: string;
  let ownerToken: string;
  let adminToken: string;
  let floristToken: string;
  let floristElsewhereToken: string;
  const staffIds: string[] = [];
  const cartTokens: string[] = [];
  const emails = new Set<string>();
  const customerIds = new Set<string>();
  let counter = 0;
  let anna: { id: string; email: string };
  let flowers: { id: string; email: string };
  let plain: { id: string; email: string };

  const http = () => request(app.getHttpServer());
  const asStaff = (token: string) => ({
    get: (url: string) =>
      http().get(url).set('Authorization', `Bearer ${token}`),
  });
  const unique = () => `${TAG}-${++counter}`;
  const newEmail = () => {
    const email = `${unique()}@example.com`;
    emails.add(email);
    return email;
  };

  /** Inserts one at a time so the UUIDv7 ids ascend. */
  const insertCustomer = async (values: {
    email: string;
    name?: string;
    phone?: string;
  }) => {
    emails.add(values.email);
    const [row] = await db.insert(customers).values(values).returning();
    customerIds.add(row!.id);
    return { id: row!.id, email: values.email };
  };

  const createStaff = async (
    role: 'admin' | 'florist',
    locationIds: string[],
  ) => {
    const user = await app.get(UsersService).create({
      email: `${unique()}-${role}@example.com`,
      name: `E2E ${role}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    staffIds.push(user.id);
    return (await app.get(SessionStore).create(user.id)).token;
  };

  /** Signs `email` in through the emailed link; returns token and id. */
  const signIn = async (email: string) => {
    await http().post('/customer-auth/link').send({ email }).expect(202);
    const [row] = await db
      .select()
      .from(notifications)
      .where(eq(notifications.recipient, email))
      .orderBy(desc(notifications.id))
      .limit(1);
    const { url } = row!.variables as { url: string };
    const { body } = await http()
      .post('/customer-auth/verify')
      .send({ token: url.split('#')[1]! })
      .expect(201);
    customerIds.add(body.customer.id);
    return { token: body.token as string, id: body.customer.id as string };
  };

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
    contactEmail: string,
    customerToken?: string,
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
          phone: '+380 44 000 00 00',
          email: contactEmail,
        },
        shipment: { method: 'pickup' },
      }),
    );
    expect(res.status).toBe(201);
    return res.body.order.number as string;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    redis = app.get(REDIS);

    const makeShop = async (name: string) =>
      (
        await app.get(LocationsService).create({
          name: `${TAG} ${name}`,
          kind: 'store',
          address: 'Test street 1',
          latitude: 50.45,
          longitude: 30.52,
          hours: [],
        })
      ).id;
    SHOP = await makeShop('shop');
    OTHER_SHOP = await makeShop('other shop');

    const owner = await app.get(UsersService).create({
      email: `${TAG}-owner@example.com`,
      name: 'E2E owner',
      password: randomUUID(),
      role: 'owner',
      locationIds: [],
    });
    staffIds.push(owner.id);
    ownerToken = (await app.get(SessionStore).create(owner.id)).token;
    adminToken = await createStaff('admin', []);
    floristToken = await createStaff('florist', [SHOP]);
    floristElsewhereToken = await createStaff('florist', [OTHER_SHOP]);

    anna = await insertCustomer({
      email: `${TAG}-anna@example.com`,
      name: 'Anna Alpha',
      phone: '+380 50 123 45 67',
    });
    flowers = await insertCustomer({
      email: `${TAG}-flowers@example.com`,
      name: `100%_flowers ${TAG}`,
    });
    plain = await insertCustomer({ email: `${TAG}-plain@example.com` });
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
      await db.delete(orders).where(inArray(orders.id, ours));
    }
    if (emails.size) {
      await db
        .delete(notifications)
        .where(inArray(notifications.recipient, [...emails]));
      await db.delete(customers).where(inArray(customers.email, [...emails]));
      await redis.del(...[...emails].map((e) => sendEmailKey(e)));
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
    for (const id of staffIds) {
      await app.get(SessionStore).revokeAll(id);
      await db.delete(users).where(eq(users.id, id));
    }
    for (const id of [SHOP, OTHER_SHOP]) {
      if (id) await db.delete(locations).where(eq(locations.id, id));
    }
    await app.close();
  });

  const idsOf = (body: { items: { id: string }[] }) =>
    body.items.map((c) => c.id);

  describe('GET /customers', () => {
    it('lists accounts newest first with the record fields', async () => {
      const { body } = await asStaff(ownerToken)
        .get(`/customers?q=${TAG}`)
        .expect(200);
      expect(idsOf(body)).toEqual([plain.id, flowers.id, anna.id]);
      expect(body.nextCursor).toBeNull();
      const record = body.items[2];
      expect(record).toMatchObject({
        id: anna.id,
        email: anna.email,
        verifiedPhone: null,
        name: 'Anna Alpha',
        phone: '+380 50 123 45 67',
        locale: null,
        lastLoginAt: null,
      });
      expect(new Date(record.createdAt).toISOString()).toBe(record.createdAt);
    });

    it('pages by cursor', async () => {
      const first = await asStaff(ownerToken)
        .get(`/customers?q=${TAG}&limit=1`)
        .expect(200);
      expect(idsOf(first.body)).toEqual([plain.id]);
      expect(first.body.nextCursor).toBe(plain.id);
      const second = await asStaff(ownerToken)
        .get(`/customers?q=${TAG}&limit=1&cursor=${first.body.nextCursor}`)
        .expect(200);
      expect(idsOf(second.body)).toEqual([flowers.id]);
    });

    it('searches a part of the email, case-insensitively', async () => {
      const { body } = await asStaff(ownerToken)
        .get(`/customers?q=${TAG.toUpperCase()}-ANNA`)
        .expect(200);
      expect(idsOf(body)).toEqual([anna.id]);
    });

    it('searches a part of the name', async () => {
      const { body } = await asStaff(ownerToken)
        .get(`/customers?q=${encodeURIComponent('anna al')}`)
        .expect(200);
      expect(idsOf(body)).toContain(anna.id);
      expect(idsOf(body)).not.toContain(plain.id);
    });

    it('searches the phone digits typed with any spacing', async () => {
      for (const q of ['50 123', '(50)123-45', '+380501234567']) {
        const { body } = await asStaff(ownerToken)
          .get(`/customers?q=${encodeURIComponent(q)}`)
          .expect(200);
        expect(idsOf(body)).toContain(anna.id);
        expect(idsOf(body)).not.toContain(plain.id);
      }
    });

    it('does not search the phone below three digits', async () => {
      const { body } = await asStaff(ownerToken)
        .get(`/customers?q=${encodeURIComponent('50')}`)
        .expect(200);
      expect(idsOf(body)).not.toContain(anna.id);
    });

    it('takes % and _ literally', async () => {
      const percent = await asStaff(ownerToken)
        .get(`/customers?q=${encodeURIComponent('%')}`)
        .expect(200);
      expect(idsOf(percent.body)).toContain(flowers.id);
      expect(idsOf(percent.body)).not.toContain(anna.id);
      expect(idsOf(percent.body)).not.toContain(plain.id);

      const mixed = await asStaff(ownerToken)
        .get(`/customers?q=${encodeURIComponent(`100%_flowers ${TAG}`)}`)
        .expect(200);
      expect(idsOf(mixed.body)).toEqual([flowers.id]);

      const underscore = await asStaff(ownerToken)
        .get(`/customers?q=${encodeURIComponent(`${TAG}_`)}`)
        .expect(200);
      expect(idsOf(underscore.body)).not.toContain(anna.id);
    });

    it('rejects a blank or too long q, and a bad cursor', async () => {
      await asStaff(ownerToken)
        .get(`/customers?q=${encodeURIComponent('   ')}`)
        .expect(400);
      await asStaff(ownerToken)
        .get(`/customers?q=${'x'.repeat(101)}`)
        .expect(400);
      await asStaff(ownerToken).get('/customers?cursor=abc').expect(400);
    });
  });

  describe('GET /customers/:id', () => {
    it('returns the record', async () => {
      const { body } = await asStaff(ownerToken)
        .get(`/customers/${anna.id}`)
        .expect(200);
      expect(body).toMatchObject({ id: anna.id, email: anna.email });
    });

    it('404 for an unknown id, 400 for a non-uuid', async () => {
      await asStaff(ownerToken).get(`/customers/${randomUUID()}`).expect(404);
      await asStaff(ownerToken).get('/customers/abc').expect(400);
    });
  });

  describe('access', () => {
    it('the permission is given to owner and admin only', () => {
      expect(permissionsOf('owner')).toContain('customers:read');
      expect(permissionsOf('admin')).toContain('customers:read');
      expect(permissionsOf('florist')).not.toContain('customers:read');
    });

    it('admin reads both routes', async () => {
      await asStaff(adminToken).get(`/customers?q=${TAG}`).expect(200);
      await asStaff(adminToken).get(`/customers/${anna.id}`).expect(200);
    });

    it('a florist gets 403 on both routes', async () => {
      await asStaff(floristToken).get('/customers').expect(403);
      await asStaff(floristToken).get(`/customers/${anna.id}`).expect(403);
    });

    it('no token gets 401', async () => {
      await http().get('/customers').expect(401);
      await http().get(`/customers/${anna.id}`).expect(401);
    });

    it('a customer token does not open the staff routes, but /customers/me still works', async () => {
      const email = newEmail();
      const { token, id } = await signIn(email);
      await http()
        .get('/customers/me')
        .set('X-Customer-Token', token)
        .expect(200)
        .expect((res) => {
          expect(res.body).toMatchObject({ id, email });
        });
      await http()
        .get(`/customers/${anna.id}`)
        .set('X-Customer-Token', token)
        .expect(401);
    });
  });

  describe('GET /orders?customerId', () => {
    it('returns account and guest orders of the customer, within the location scope', async () => {
      const email = newEmail();
      const { token, id } = await signIn(email);
      const variantId = await newVariant();
      const accountOrder = await placeOrder(variantId, email, token);
      const guestOrder = await placeOrder(variantId, email.toUpperCase());
      const strangerOrder = await placeOrder(variantId, newEmail());

      const numbersOf = (body: { items: { number: string }[] }) =>
        body.items.map((o) => o.number).sort();

      const { body } = await asStaff(ownerToken)
        .get(`/orders?customerId=${id}`)
        .expect(200);
      expect(numbersOf(body)).toEqual([accountOrder, guestOrder].sort());
      expect(numbersOf(body)).not.toContain(strangerOrder);

      // The order names the account it was placed from; a guest order none (ADM-08).
      const placed = await asStaff(ownerToken)
        .get(`/orders/${accountOrder}`)
        .expect(200);
      expect(placed.body.customerId).toBe(id);
      const guest = await asStaff(ownerToken)
        .get(`/orders/${guestOrder}`)
        .expect(200);
      expect(guest.body.customerId).toBeNull();

      // The same set the customer sees.
      const mine = await http()
        .get('/orders/mine')
        .set('X-Customer-Token', token)
        .expect(200);
      expect(numbersOf(mine.body)).toEqual(numbersOf(body));

      // A florist of the store sees them, a florist of another store not.
      const here = await asStaff(floristToken)
        .get(`/orders?customerId=${id}`)
        .expect(200);
      expect(numbersOf(here.body)).toEqual([accountOrder, guestOrder].sort());
      const elsewhere = await asStaff(floristElsewhereToken)
        .get(`/orders?customerId=${id}`)
        .expect(200);
      expect(elsewhere.body.items).toEqual([]);

      // Paging keeps the filter.
      const page = await asStaff(ownerToken)
        .get(`/orders?customerId=${id}&limit=1`)
        .expect(200);
      expect(page.body.items).toHaveLength(1);
      expect(page.body.nextCursor).not.toBeNull();
    });

    it('an unknown customer gives an empty page, a non-uuid is 400', async () => {
      const { body } = await asStaff(ownerToken)
        .get(`/orders?customerId=${randomUUID()}`)
        .expect(200);
      expect(body).toEqual({ items: [], nextCursor: null });
      await asStaff(ownerToken).get('/orders?customerId=abc').expect(400);
    });
  });
});
