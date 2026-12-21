// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  Outbox,
  OutboxInbox,
  OutboxRelay,
  type OutboxHandlerContext,
  type OutboxMessage,
} from '@nestjs/outbox';
import { Test } from '@nestjs/testing';
import { asc, eq, inArray, like, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterEach, vi } from 'vitest';
import { realtimeLocationSales } from '../src/analytics/analytics.schema.js';
import {
  REALTIME_SALES_CONSUMER,
  RealtimeSales,
} from '../src/analytics/realtime-sales.service.js';
import { AppModule } from '../src/app.module.js';
import { cartItems, carts } from '../src/cart/cart.schema.js';
import { hashCartToken } from '../src/cart/cart.service.js';
import {
  prices,
  products,
  productVariants,
} from '../src/catalog/catalog.schema.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../src/database/database.module.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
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
import {
  ORDER_SALE_POSTED_TOPIC,
  type OrderSalePostedPayload,
} from '../src/orders/order-events.js';
import {
  orderAdjustments,
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import { paymentEvents, payments } from '../src/payments/payments.schema.js';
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

describe('Real-time sales rollup (e2e)', { timeout: 20_000 }, () => {
  let app: INestApplication<App>;
  let db: Database;
  let STORE: string;
  /** Locations of the synthetic deliveries: no real sale ever lands there. */
  let SYN_A: string;
  let SYN_B: string;
  let SYN_C: string;
  let counter = 0;
  const cartTokens: string[] = [];
  const userIds: string[] = [];
  const sessions: Record<string, string> = {};

  const unique = () => `${TAG}-${++counter}`;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({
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
      email: `e2e-rtsales-${who}-${randomUUID()}@example.com`,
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

  /** An online order at the store, `confirmed` (paid online, or to pay in the store). */
  const onlineOrder = async (
    options: { courier?: boolean; payOnline?: boolean } = {},
  ): Promise<string> => {
    const variantId = await newVariant(STORE);
    const { body: cart } = await http()
      .post('/cart')
      .send({ locationId: STORE })
      .expect(201);
    cartTokens.push(cart.token);
    await http()
      .put(`/cart/items/${variantId}`)
      .set('X-Cart-Token', cart.token)
      .send({ qty: 2 })
      .expect(200);
    const online = options.payOnline ?? Boolean(options.courier);
    const { body } = await http()
      .post('/orders')
      .set('X-Cart-Token', cart.token)
      .send({
        contact: { name: `Buyer ${unique()}`, phone: '+380 50 123 45 67' },
        shipment: options.courier ? courier : { method: 'pickup' },
        paymentMethod: online ? 'online' : 'in_store',
      })
      .expect(201);
    if (online) await payOrder(app.getHttpServer(), body.token).expect(201);
    return body.order.number as string;
  };

  const step = (number: string, event: string) =>
    as('owner').post(`/orders/${number}/transitions`, { event });

  /** A counter sale at the store; returns the order number. */
  const counterSale = async (): Promise<string> => {
    const shift = await http()
      .get(`/pos/locations/${STORE}/shift`)
      .set('Authorization', `Bearer ${sessions.florist}`)
      .expect(200);
    if (!shift.body.current) {
      await as('florist')
        .post(`/pos/locations/${STORE}/shift`, { openingCash: '10000' })
        .expect(201);
    }
    const variantId = await newVariant(STORE);
    const { body } = await http()
      .post('/pos/sales')
      .set('Authorization', `Bearer ${sessions.florist}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        locationId: STORE,
        lines: [{ variantId, qty: 1 }],
        paymentMethod: 'pos_cash',
        expectedTotal: PRICE,
        expectedCashDue: PRICE,
      })
      .expect(201);
    return body.number as string;
  };

  /** The `orders.sale-posted` messages added since the spy was set. */
  const salesAdded = (add: ReturnType<typeof spyOnAdd>) =>
    add.mock.calls
      .flatMap(([, message]) => (Array.isArray(message) ? message : [message]))
      .filter((m) => m.topic === ORDER_SALE_POSTED_TOPIC);
  const spyOnAdd = () => vi.spyOn(app.get(Outbox), 'add');

  /**
   * Delivers a payload to the real handler with the real inbox, as the relay
   * does: the context's `processInTransaction` is the dispatcher's, bound to
   * the consumer and the message id.
   */
  const deliver = (payload: OrderSalePostedPayload, messageId: string) => {
    const inbox = app.get(OutboxInbox);
    const context: OutboxHandlerContext<Transaction> = {
      message: {
        id: messageId,
        topic: ORDER_SALE_POSTED_TOPIC,
      } as OutboxMessage,
      consumer: REALTIME_SALES_CONSUMER,
      attempt: 1,
      signal: new AbortController().signal,
      processInTransaction: (tx, work) =>
        inbox.processInTransaction(
          tx,
          REALTIME_SALES_CONSUMER,
          messageId,
          work,
        ),
    };
    return app.get(RealtimeSales).handle(payload, context);
  };

  const salePayload = (
    locationId: string,
    postedAt: string,
    channel: 'online' | 'pos' = 'pos',
  ): OrderSalePostedPayload => ({
    orderId: randomUUID(),
    locationId,
    channel,
    postedAt,
    itemsQty: 2,
    goodsRevenue: '24000',
    shippingRevenue: '5000',
    cost: '1500',
  });

  const rowsOf = (locationId: string) =>
    db
      .select()
      .from(realtimeLocationSales)
      .where(eq(realtimeLocationSales.locationId, locationId))
      .orderBy(asc(realtimeLocationSales.bucketStart));

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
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
    [STORE, SYN_A, SYN_B, SYN_C] = (
      await Promise.all([shop('s'), shop('a'), shop('b'), shop('c')])
    ).map((l) => l.id);

    await staff('owner', 'owner', []);
    await staff('florist', 'florist', [STORE]);
    await http()
      .put(`/locations/${STORE}/delivery-zones`)
      .set('Authorization', `Bearer ${sessions.owner}`)
      .send({ zones: [{ radiusM: 5000, cost: '0' }] })
      .expect(200);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (!app) return;
    const locationIds = [STORE, SYN_A, SYN_B, SYN_C].filter(Boolean);
    if (locationIds.length) {
      // The app's relay may still hold a sale message of the store: let it land first.
      await app.get(OutboxRelay).runOnce();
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
      await db
        .delete(realtimeLocationSales)
        .where(inArray(realtimeLocationSales.locationId, locationIds));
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

  describe('message orders.sale-posted', () => {
    it('is added once by a counter sale, with the figures of the order', async () => {
      const add = spyOnAdd();
      const number = await counterSale();
      const added = salesAdded(add);
      expect(added).toHaveLength(1);

      const [order] = await db
        .select()
        .from(orders)
        .where(eq(orders.number, number));
      const items = await db
        .select({
          qty: sql<string>`coalesce(sum(${orderItems.qty}), 0)::text`,
          cost: sql<string>`coalesce(sum(${orderItems.cost}), 0)::text`,
        })
        .from(orderItems)
        .where(eq(orderItems.orderId, order!.id));
      const message = added[0]!;
      expect(message.key).toBe(order!.id);
      const payload = message.payload as OrderSalePostedPayload;
      expect(payload).toMatchObject({
        orderId: order!.id,
        locationId: STORE,
        channel: 'pos',
        itemsQty: Number(items[0]!.qty),
        goodsRevenue: String(order!.itemTotal + order!.adjustmentTotal),
        shippingRevenue: String(order!.shipmentTotal),
        cost: items[0]!.cost,
      });
      expect(Number(items[0]!.cost)).toBeGreaterThan(0);

      const same = await db.execute<{ same: boolean }>(sql`
        select min(created_at) = ${payload.postedAt}::timestamptz as same
        from stock_movements
        where source_type = 'order' and source_id = ${order!.id}
          and type in ('sale_online', 'sale_pos')
      `);
      expect(same.rows[0]!.same).toBe(true);
    });

    it('is added by the pickup complete only, not by the steps before it', async () => {
      const number = await onlineOrder({ payOnline: true });
      const add = spyOnAdd();
      for (const event of ['start_assembly', 'mark_ready']) {
        await step(number, event).expect(200);
      }
      expect(salesAdded(add)).toHaveLength(0);
      await step(number, 'complete').expect(200);
      const added = salesAdded(add);
      expect(added).toHaveLength(1);
      expect(added[0]!.payload).toMatchObject({
        locationId: STORE,
        channel: 'online',
      });
    });

    it('is added by the courier dispatch only, not by its complete', async () => {
      const number = await onlineOrder({ courier: true });
      const add = spyOnAdd();
      await step(number, 'start_assembly').expect(200);
      expect(salesAdded(add)).toHaveLength(0);
      await step(number, 'dispatch').expect(200);
      expect(salesAdded(add)).toHaveLength(1);
      await step(number, 'complete').expect(200);
      expect(salesAdded(add)).toHaveLength(1);
    });

    it('is not added by a confirmation or a cancel', async () => {
      const add = spyOnAdd();
      const number = await onlineOrder({ payOnline: false });
      await as('owner').post(`/orders/${number}/cancel`).expect(200);
      expect(salesAdded(add)).toHaveLength(0);
    });
  });

  describe('consumer analytics.realtime-sales', () => {
    it('receives the sales of the store through the relay: the rollup equals the documents', async () => {
      // The tests above posted three sales at the store (counter, pickup, courier).
      const expected = await db.execute<{
        orders_count: string;
        goods_revenue: string;
        cost: string;
      }>(sql`
        select count(*)::text as orders_count,
          sum(o.item_total + o.adjustment_total)::text as goods_revenue,
          coalesce(sum((select sum(i.cost) from order_items i where i.order_id = o.id)), 0)::text as cost
        from orders o
        where o.location_id = ${STORE}
          and exists (select 1 from stock_movements m
            where m.source_type = 'order' and m.source_id = o.id
              and m.type in ('sale_online', 'sale_pos'))
      `);
      expect(expected.rows[0]!.orders_count).toBe('3');
      const totals = async () => {
        const rows = await rowsOf(STORE);
        return {
          orders_count: String(rows.reduce((n, r) => n + r.ordersCount, 0)),
          goods_revenue: String(rows.reduce((n, r) => n + r.goodsRevenue, 0n)),
          cost: String(rows.reduce((n, r) => n + r.cost, 0n)),
        };
      };
      const relay = app.get(OutboxRelay);
      for (let i = 0; i < 20; i++) {
        if ((await totals()).orders_count === '3') break;
        await relay.runOnce();
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(await totals()).toEqual(expected.rows[0]);
    });

    it('adds two sales of one bucket to one row', async () => {
      await deliver(
        salePayload(SYN_A, '2020-03-10T12:03:00.000001Z'),
        randomUUID(),
      );
      await deliver(
        salePayload(SYN_A, '2020-03-10T12:14:59.999999Z'),
        randomUUID(),
      );
      const rows = await rowsOf(SYN_A);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        bucketStart: new Date('2020-03-10T12:00:00Z'),
        channel: 'pos',
        ordersCount: 2,
        itemsQty: 4n,
        goodsRevenue: 48000n,
        shippingRevenue: 10000n,
        cost: 3000n,
      });
    });

    it('counts a message delivered twice once', async () => {
      const messageId = randomUUID();
      const payload = salePayload(SYN_B, '2020-03-10T12:07:00Z', 'online');
      await deliver(payload, messageId);
      await deliver(payload, messageId);
      const rows = await rowsOf(SYN_B);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ ordersCount: 1, goodsRevenue: 24000n });
    });
  });

  describe('buckets', () => {
    it('splits 12:14:59.999999 and 12:15:00 UTC into two rows', async () => {
      const sales = app.get(RealtimeSales);
      await db.transaction(async (tx) => {
        await sales.add(tx, salePayload(SYN_C, '2020-03-10T12:14:59.999999Z'));
        await sales.add(tx, salePayload(SYN_C, '2020-03-10T12:15:00Z'));
      });
      const rows = await rowsOf(SYN_C);
      expect(rows.map((r) => r.bucketStart.toISOString())).toEqual([
        '2020-03-10T12:00:00.000Z',
        '2020-03-10T12:15:00.000Z',
      ]);
      expect(rows.map((r) => r.ordersCount)).toEqual([1, 1]);
    });
  });
});
