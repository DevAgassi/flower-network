// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
// Runs alone (see vitest.config.e2e.ts): it drives the outbox relay itself.
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Outbox, OutboxRelay } from '@nestjs/outbox';
import { Test } from '@nestjs/testing';
import { eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterEach, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { cartItems, carts } from '../src/cart/cart.schema.js';
import { hashCartToken } from '../src/cart/cart.service.js';
import {
  prices,
  products,
  productVariants,
} from '../src/catalog/catalog.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import {
  deliveryZones,
  shipments,
  shippingRates,
} from '../src/fulfillment/fulfillment.schema.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { StockLedger } from '../src/inventory/stock-ledger.service.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';
import { ORDER_STATE_CHANGED_TOPIC } from '../src/orders/order-events.js';
import {
  orderAdjustments,
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import { paymentEvents, payments } from '../src/payments/payments.schema.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import { cashOperations, cashShifts } from '../src/pos/pos.schema.js';
import { payOrder } from './payment-helpers.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** Every slug, SKU, name and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

const PRICE = '12000';
const courier = {
  method: 'courier',
  address: 'Khreshchatyk 1, apt 5, Kyiv',
  latitude: 50.46,
  longitude: 30.52,
};

interface FeedEvent {
  type: string;
  data: string;
}

describe('POS order queue and feed (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let baseUrl: string;
  let STORE_A: string;
  let STORE_B: string;
  let STORE_C: string;
  let counter = 0;
  const cartTokens: string[] = [];
  const userIds: string[] = [];
  const sessions: Record<string, string> = {};
  const aborts: AbortController[] = [];

  const unique = () => `${TAG}-${++counter}`;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) =>
      http().get(url).set('Authorization', `Bearer ${sessions[who]}`),
    post: (url: string, body: object = {}) =>
      http()
        .post(url)
        .set('Authorization', `Bearer ${sessions[who]}`)
        .send(body),
    patch: (url: string, body: object) =>
      http()
        .patch(url)
        .set('Authorization', `Bearer ${sessions[who]}`)
        .send(body),
  });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-posorders-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    sessions[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  const newVariant = async (locationId: string, qty = 20): Promise<string> => {
    const id = unique();
    const { body } = await as('owner')
      .post('/products', {
        name: `Flower ${id}`,
        slug: id,
        sku: id,
        price: PRICE,
      })
      .expect(201);
    await as('owner')
      .patch(`/products/${body.id}`, { status: 'active' })
      .expect(200);
    const variantId = body.variants[0].id as string;
    await receiveStock(db, app.get(StockLedger), locationId, variantId, qty);
    return variantId;
  };

  /**
   * An online order at the store, left `confirmed` (paid online, or placed
   * for payment in the store).
   */
  const onlineOrder = async (
    locationId: string,
    options: {
      courier?: boolean;
      payOnline?: boolean;
      recipient?: { name: string; phone: string };
      isAnonymous?: boolean;
    } = {},
  ): Promise<{ number: string; contactName: string }> => {
    const variantId = await newVariant(locationId);
    const { body: cart } = await http()
      .post('/cart')
      .send({ locationId })
      .expect(201);
    cartTokens.push(cart.token);
    await http()
      .put(`/cart/items/${variantId}`)
      .set('X-Cart-Token', cart.token)
      .send({ qty: 1 })
      .expect(200);
    const contactName = `Buyer ${unique()}`;
    const shipment = options.courier
      ? courier
      : {
          method: 'pickup',
          ...(options.recipient ? { recipient: options.recipient } : {}),
          ...(options.isAnonymous ? { isAnonymous: true } : {}),
        };
    const online = options.payOnline ?? Boolean(options.courier);
    const { body } = await http()
      .post('/orders')
      .set('X-Cart-Token', cart.token)
      .send({
        contact: { name: contactName, phone: '+380 50 123 45 67' },
        shipment,
        paymentMethod: online ? 'online' : 'in_store',
      })
      .expect(201);
    if (online) await payOrder(app.getHttpServer(), body.token).expect(201);
    return { number: body.order.number as string, contactName };
  };

  const step = (who: string, number: string, event: string) =>
    as(who).post(`/orders/${number}/transitions`, { event });
  const queue = (who: string, locationId: string, query = '') =>
    as(who).get(`/pos/locations/${locationId}/orders${query}`);
  const numbersOf = (body: { items: { number: string }[] }) =>
    body.items.map((i) => i.number);

  /** Opens a stream with fetch and collects its events until aborted. */
  const openFeed = async (who: string, locationId: string) => {
    const abort = new AbortController();
    aborts.push(abort);
    const res = await fetch(`${baseUrl}/pos/locations/${locationId}/feed`, {
      headers: { Authorization: `Bearer ${sessions[who]}` },
      signal: abort.signal,
    });
    const events: FeedEvent[] = [];
    const done = (async () => {
      if (!res.body) return;
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        for await (const chunk of res.body) {
          buffer += decoder.decode(chunk, { stream: true });
          let end: number;
          while ((end = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const type = /^event: (.*)$/m.exec(block)?.[1];
            const data = /^data: (.*)$/m.exec(block)?.[1] ?? '';
            if (type) events.push({ type, data });
          }
        }
      } catch {
        // aborted
      }
    })();
    return { res, events, abort, done };
  };

  /** Runs the relay until `done` holds (the app's own relay races ours). */
  const until = async (done: () => boolean) => {
    const relay = app.get(OutboxRelay);
    for (let i = 0; i < 40; i++) {
      await relay.runOnce();
      if (done()) return;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error('The event did not arrive in time');
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    baseUrl = `http://127.0.0.1:${((app.getHttpServer() as unknown as Server).address() as AddressInfo).port}`;
    db = app.get(DATABASE);

    const directory = app.get(LocationsService);
    const shop = (suffix: string) =>
      directory.create({
        name: `${TAG} ${suffix}`,
        kind: 'store',
        address: 'Test street 1',
        latitude: 50.45,
        longitude: 30.52,
        hours: [],
      });
    [STORE_A, STORE_B, STORE_C] = (
      await Promise.all([shop('a'), shop('b'), shop('c')])
    ).map((l) => l.id);

    await staff('owner', 'owner', []);
    await staff('florist', 'florist', [STORE_A, STORE_C]);
    await staff('manager', 'florist', [STORE_B]);
    await staff('courier', 'courier', [STORE_A]);
    for (const id of [STORE_A, STORE_B, STORE_C]) {
      await http()
        .put(`/locations/${id}/delivery-zones`)
        .set('Authorization', `Bearer ${sessions.owner}`)
        .send({ zones: [{ radiusM: 5000, cost: '0' }] })
        .expect(200);
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    for (const abort of aborts) abort.abort();
    if (!app) return;
    const locationIds = [STORE_A, STORE_B, STORE_C].filter(Boolean);
    if (locationIds.length) {
      const shiftIds = (
        await db
          .select({ id: cashShifts.id })
          .from(cashShifts)
          .where(inArray(cashShifts.locationId, locationIds))
      ).map((x) => x.id);
      const ours = (
        await db
          .select({ id: orders.id })
          .from(orders)
          .where(inArray(orders.locationId, locationIds))
      ).map((o) => o.id);
      if (shiftIds.length) {
        await db
          .delete(fiscalDocuments)
          .where(inArray(fiscalDocuments.cashShiftId, shiftIds));
        await db
          .delete(cashOperations)
          .where(inArray(cashOperations.shiftId, shiftIds));
        await db.delete(cashShifts).where(inArray(cashShifts.id, shiftIds));
      }
      if (ours.length) {
        const paymentIds = (
          await db
            .select({ id: payments.id })
            .from(payments)
            .where(inArray(payments.orderId, ours))
        ).map((p) => p.id);
        if (paymentIds.length) {
          await db
            .delete(paymentEvents)
            .where(inArray(paymentEvents.paymentId, paymentIds));
        }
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
      await purgeStock(db, locationIds);
    }
    if (cartTokens.length) {
      await db
        .delete(carts)
        .where(inArray(carts.tokenHash, cartTokens.map(hashCartToken)));
    }
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    if (userIds.length)
      await db.delete(users).where(inArray(users.id, userIds));
    if (locationIds.length) {
      await db
        .delete(deliveryZones)
        .where(inArray(deliveryZones.locationId, locationIds));
      await db.delete(locations).where(inArray(locations.id, locationIds));
    }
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
    await app.close();
  });

  describe('GET /pos/locations/{id}/orders', () => {
    it('lists the online orders to work on, oldest first, with shipment fields', async () => {
      const recipient = { name: `Rec ${unique()}`, phone: '+380 67 765 43 21' };
      const confirmed = await onlineOrder(STORE_A, {
        payOnline: true,
        recipient,
        isAnonymous: true,
      });
      const assembling = await onlineOrder(STORE_A);
      await step('florist', assembling.number, 'start_assembly').expect(200);
      const ready = await onlineOrder(STORE_A);
      await step('florist', ready.number, 'start_assembly').expect(200);
      await step('florist', ready.number, 'mark_ready').expect(200);
      const withCourier = await onlineOrder(STORE_A, { courier: true });
      await step('florist', withCourier.number, 'start_assembly').expect(200);
      await step('florist', withCourier.number, 'dispatch').expect(200);
      const done = await onlineOrder(STORE_A, { courier: true });
      await step('florist', done.number, 'start_assembly').expect(200);
      await step('florist', done.number, 'dispatch').expect(200);
      await step('florist', done.number, 'complete').expect(200);
      const elsewhere = await onlineOrder(STORE_B);

      const { body } = await queue('florist', STORE_A).expect(200);
      expect(numbersOf(body)).toEqual([
        confirmed.number,
        assembling.number,
        withCourier.number,
      ]);
      expect(body.nextCursor).toBeNull();
      expect(numbersOf(body)).not.toContain(elsewhere.number);
      expect(body.items[0]).toEqual({
        number: confirmed.number,
        state: 'confirmed',
        shipmentMethod: 'pickup',
        slotStart: null,
        slotEnd: null,
        paymentMethod: 'online',
        paymentState: 'paid',
        contactName: confirmed.contactName,
        recipientName: recipient.name,
        isAnonymous: true,
        itemCount: 1,
        placedAt: expect.any(String),
      });
      expect(body.items[1]).toMatchObject({
        paymentMethod: 'in_store',
        paymentState: 'pending',
        recipientName: null,
        isAnonymous: false,
      });
      expect(body.items[2]).toMatchObject({
        state: 'in_delivery',
        shipmentMethod: 'courier',
      });
    });

    it('filters by state and pages by cursor', async () => {
      const first = await onlineOrder(STORE_C, { payOnline: true });
      const second = await onlineOrder(STORE_C, { payOnline: true });
      await step('florist', second.number, 'start_assembly').expect(200);

      const onlyNew = await queue(
        'florist',
        STORE_C,
        '?state=confirmed',
      ).expect(200);
      expect(numbersOf(onlyNew.body)).toEqual([first.number]);
      const onlyAssembling = await queue(
        'florist',
        STORE_C,
        '?state=assembling',
      ).expect(200);
      expect(numbersOf(onlyAssembling.body)).toEqual([second.number]);

      const page = await queue('florist', STORE_C, '?limit=1').expect(200);
      expect(numbersOf(page.body)).toEqual([first.number]);
      expect(page.body.nextCursor).toEqual(expect.any(String));
      const next = await queue(
        'florist',
        STORE_C,
        `?limit=1&cursor=${page.body.nextCursor}`,
      ).expect(200);
      expect(numbersOf(next.body)).toEqual([second.number]);
      expect(next.body.nextCursor).toBeNull();
    });

    it('refuses bad input, no session, no access and a non-store', async () => {
      await queue('florist', STORE_A, '?state=placed').expect(400);
      await queue('florist', STORE_A, '?limit=0').expect(400);
      await http().get(`/pos/locations/${STORE_A}/orders`).expect(401);
      await queue('manager', STORE_A).expect(403);
      await queue('owner', randomUUID()).expect(404);
      await queue('florist', randomUUID()).expect(403);
      await queue('courier', STORE_A).expect(403);
    });

    it('does not list a counter sale', async () => {
      await openShiftC();
      const variantId = await newVariant(STORE_C);
      const sale = await http()
        .post('/pos/sales')
        .set('Authorization', `Bearer ${sessions.florist}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          locationId: STORE_C,
          lines: [{ variantId, qty: 1 }],
          paymentMethod: 'pos_cash',
          expectedTotal: PRICE,
          expectedCashDue: PRICE,
        })
        .expect(201);
      const { body } = await queue('florist', STORE_C).expect(200);
      expect(numbersOf(body)).not.toContain(sale.body.number);
    });
  });

  /** Opens the shift of store C unless a test before did; sales need it. */
  async function openShiftC(): Promise<void> {
    const res = await as('florist').get(`/pos/locations/${STORE_C}/shift`);
    expect(res.status).toBe(200);
    if (res.body.current) return;
    await as('florist')
      .post(`/pos/locations/${STORE_C}/shift`, { openingCash: '10000' })
      .expect(201);
  }

  describe('outbox message orders.state-changed', () => {
    it('is written on a transition of an online order and not for a counter sale', async () => {
      const add = vi.spyOn(app.get(Outbox), 'add');
      const order = await onlineOrder(STORE_B, { payOnline: true });
      const added = () =>
        add.mock.calls
          .flatMap(([, message]) =>
            Array.isArray(message) ? message : [message],
          )
          .filter((m) => m.topic === ORDER_STATE_CHANGED_TOPIC);
      // Paying confirmed it.
      expect(added()).toHaveLength(1);
      await step('owner', order.number, 'start_assembly').expect(200);
      expect(added()).toHaveLength(2);
      expect(added()[1]).toMatchObject({
        topic: ORDER_STATE_CHANGED_TOPIC,
        payload: {
          number: order.number,
          locationId: STORE_B,
          channel: 'online',
          event: 'start_assembly',
          previousState: 'confirmed',
          state: 'assembling',
          shipmentMethod: null,
        },
      });
      const [row] = await db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.number, order.number));
      expect(added()[1]!.key).toBe(row!.id);

      // A counter sale at store C.
      await openShiftC();
      const before = added().length;
      const variantId = await newVariant(STORE_C);
      await http()
        .post('/pos/sales')
        .set('Authorization', `Bearer ${sessions.florist}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          locationId: STORE_C,
          lines: [{ variantId, qty: 1 }],
          paymentMethod: 'pos_cash',
          expectedTotal: PRICE,
          expectedCashDue: PRICE,
        })
        .expect(201);
      expect(added()).toHaveLength(before);
    });
  });

  describe('GET /pos/locations/{id}/feed', () => {
    it('refuses without a session, without access and for a non-store', async () => {
      await http().get(`/pos/locations/${STORE_A}/feed`).expect(401);
      await as('manager').get(`/pos/locations/${STORE_A}/feed`).expect(403);
      await as('owner').get(`/pos/locations/${randomUUID()}/feed`).expect(404);
    });

    it('sends ready, then an order event to the streams of that store only', async () => {
      const a = await openFeed('florist', STORE_A);
      const b = await openFeed('manager', STORE_B);
      expect(a.res.status).toBe(200);
      expect(a.res.headers.get('content-type')).toContain('text/event-stream');
      await until(() => a.events.length > 0 && b.events.length > 0);
      expect(a.events[0]!.type).toBe('ready');
      expect(b.events[0]!.type).toBe('ready');

      const order = await onlineOrder(STORE_A, { payOnline: true });
      // Earlier tests' events of store A may still arrive: watch this order's.
      const ofOrder = () =>
        a.events.filter(
          (e) => e.type === 'order' && e.data.includes(order.number),
        );
      await until(() => ofOrder().length > 0);
      const event = ofOrder()[0]!;
      expect(JSON.parse(event.data)).toMatchObject({
        number: order.number,
        event: 'confirm',
        previousState: 'placed',
        state: 'confirmed',
        occurredAt: expect.any(String),
      });
      // Let the relay deliver everything, then check the other store heard nothing.
      await app.get(OutboxRelay).runOnce();
      await new Promise((r) => setTimeout(r, 500));
      // Earlier tests' events of store B may still arrive; none is this order's.
      expect(b.events.filter((e) => e.data.includes(order.number))).toEqual([]);

      await step('florist', order.number, 'start_assembly').expect(200);
      await until(() => ofOrder().length === 2);
      a.abort.abort();
      b.abort.abort();
      await Promise.all([a.done, b.done]);
    });
  });
});
