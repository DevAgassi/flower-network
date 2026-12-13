// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { cartItems, carts } from '../src/cart/cart.schema.js';
import { hashCartToken } from '../src/cart/cart.service.js';
import {
  prices,
  products,
  productVariants,
  variantComponents,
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
import {
  locationStocks,
  stockMovements,
  stockReservations,
} from '../src/inventory/inventory.schema.js';
import { StockLedger } from '../src/inventory/stock-ledger.service.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';
import {
  orderAdjustments,
  orderItemComponents,
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import { payments } from '../src/payments/payments.schema.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import { cashOperations, cashShifts } from '../src/pos/pos.schema.js';
import { INVARIANTS } from '../src/seed/invariants.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** Every slug, SKU and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

type Line = { variantId: string; qty: number };

describe('POS quick sale (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let OTHER_SHOP: string;
  let WAREHOUSE: string;
  let counter = 0;
  const cartTokens: string[] = [];
  const userIds: string[] = [];
  const sessions: Record<string, string> = {};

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
    put: (url: string, body: object) =>
      http()
        .put(url)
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
      email: `e2e-pos-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    sessions[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  /** A product with a master variant; active and priced unless told otherwise. */
  const newVariant = async (
    options: { price?: string | null; status?: 'active' | 'draft' } = {},
  ) => {
    const { price = '12000', status = 'active' } = options;
    const id = unique();
    const { body } = await as('owner')
      .post('/products', {
        name: `Flower ${id}`,
        slug: id,
        sku: id,
        ...(price ? { price } : {}),
      })
      .expect(201);
    if (status === 'active') {
      await as('owner')
        .patch(`/products/${body.id}`, { status: 'active' })
        .expect(200);
    }
    return {
      id: body.variants[0].id as string,
      productId: body.id as string,
      sku: body.variants[0].sku as string,
      name: `Flower ${id}`,
    };
  };

  const stock = (variantId: string, locationId: string, qty = 20) =>
    receiveStock(db, app.get(StockLedger), locationId, variantId, qty, 100n);

  const physical = async (variantId: string, locationId: string) => {
    const [row] = await db
      .select({ qty: locationStocks.physicalQty })
      .from(locationStocks)
      .where(
        and(
          eq(locationStocks.variantId, variantId),
          eq(locationStocks.locationId, locationId),
        ),
      );
    return row?.qty ?? 0;
  };

  const orderCount = async (locationId: string) =>
    (
      await db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.locationId, locationId))
    ).length;

  const withKey = async (key: string) =>
    db.select({ id: orders.id }).from(orders).where(eq(orders.posSaleKey, key));

  const sell = (
    who: string,
    body: object,
    key: string | null = randomUUID(),
  ) => {
    const req = http()
      .post('/pos/sales')
      .set('Authorization', `Bearer ${sessions[who]}`);
    if (key !== null) req.set('Idempotency-Key', key);
    return req.send(body);
  };

  const ticket = (
    locationId: string,
    lines: Line[],
    expectedTotal: string,
    paymentMethod: 'pos_cash' | 'pos_card' = 'pos_cash',
    expectedCashDue: string = expectedTotal,
  ) => ({
    locationId,
    lines,
    paymentMethod,
    expectedTotal,
    ...(paymentMethod === 'pos_cash' ? { expectedCashDue } : {}),
  });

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
    [SHOP, OTHER_SHOP] = (await Promise.all([shop('shop'), shop('other')])).map(
      (l) => l.id,
    );
    WAREHOUSE = (
      await directory.create({
        name: `${TAG} warehouse`,
        kind: 'warehouse',
        address: 'Test street 2',
        hours: [],
      })
    ).id;

    await staff('owner', 'owner', []);
    await staff('admin', 'admin', []);
    await staff('florist', 'florist', [SHOP]);
    await staff('courier', 'courier', [SHOP]);

    // Counter sales need an open cash shift at the store (POS-02).
    for (const id of [SHOP, OTHER_SHOP]) {
      await as('owner')
        .post(`/pos/locations/${id}/shift`, { openingCash: '0' })
        .expect(201);
    }
  });

  afterAll(async () => {
    if (!app) return;
    const locationIds = [SHOP, OTHER_SHOP, WAREHOUSE].filter(Boolean);
    if (locationIds.length) {
      const shiftIds = (
        await db
          .select({ id: cashShifts.id })
          .from(cashShifts)
          .where(inArray(cashShifts.locationId, locationIds))
      ).map((x) => x.id);
      if (shiftIds.length) {
        await db
          .delete(fiscalDocuments)
          .where(inArray(fiscalDocuments.cashShiftId, shiftIds));
        await db
          .delete(cashOperations)
          .where(inArray(cashOperations.shiftId, shiftIds));
        await db.delete(cashShifts).where(inArray(cashShifts.id, shiftIds));
      }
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
        const ourItems = (
          await db
            .select({ id: orderItems.id })
            .from(orderItems)
            .where(inArray(orderItems.orderId, ours))
        ).map((i) => i.id);
        if (ourItems.length) {
          await db
            .delete(orderItemComponents)
            .where(inArray(orderItemComponents.orderItemId, ourItems));
        }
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
    }
    if (cartTokens.length) {
      await db
        .delete(carts)
        .where(inArray(carts.tokenHash, cartTokens.map(hashCartToken)));
    }
    if (locationIds.length) await purgeStock(db, locationIds);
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
        // Kit recipes reference variants on both sides.
        await db
          .delete(variantComponents)
          .where(inArray(variantComponents.kitVariantId, variantIds));
        await db
          .delete(variantComponents)
          .where(inArray(variantComponents.componentVariantId, variantIds));
      }
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ids));
      await db.delete(products).where(inArray(products.id, ids));
    }
    await app.close();
  });

  describe('POST /pos/sales', () => {
    it('sells for cash: completed and paid, payment, stock, FIFO cost, history', async () => {
      const roses = await newVariant({ price: '12000' });
      const ribbon = await newVariant({ price: '3000' });
      await stock(roses.id, SHOP, 10);
      await stock(ribbon.id, SHOP, 5);

      const { body } = await sell(
        'florist',
        ticket(
          SHOP,
          [
            { variantId: roses.id, qty: 3 },
            { variantId: ribbon.id, qty: 1 },
          ],
          '39000',
        ),
      ).expect(201);

      expect(body).toMatchObject({
        channel: 'pos',
        state: 'completed',
        paymentState: 'paid',
        paymentMethod: 'in_store',
        shipmentState: 'delivered',
        locale: null,
        contact: null,
        locationId: SHOP,
        itemTotal: '39000',
        total: '39000',
        paymentTotal: '39000',
        adjustments: [],
        shipment: { method: 'pickup', state: 'delivered', cost: '0' },
        payment: {
          method: 'pos_cash',
          provider: 'pos',
          state: 'completed',
          amount: '39000',
        },
      });
      expect(body.number).toMatch(/^R[0-9]{9}$/);
      expect(body.payment.settledAt).not.toBeNull();
      // A florist has no `inventory:costs`.
      expect(body.items[0]).toMatchObject({ unitCost: null, cost: null });

      expect(await physical(roses.id, SHOP)).toBe(7);
      expect(await physical(ribbon.id, SHOP)).toBe(4);
      const movements = await db
        .select()
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.locationId, SHOP),
            eq(stockMovements.type, 'sale_pos'),
            inArray(stockMovements.variantId, [roses.id, ribbon.id]),
          ),
        );
      expect(movements.map((m) => m.qty).sort((a, b) => a - b)).toEqual([
        -3, -1,
      ]);
      const active = await db
        .select({ id: stockReservations.id })
        .from(stockReservations)
        .where(
          and(
            eq(stockReservations.locationId, SHOP),
            eq(stockReservations.state, 'active'),
            inArray(stockReservations.variantId, [roses.id, ribbon.id]),
          ),
        );
      expect(active).toHaveLength(0);

      const view = (await as('owner').get(`/orders/${body.number}`).expect(200))
        .body;
      expect(view.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            sku: roses.sku,
            unitCost: '100',
            cost: '300',
          }),
        ]),
      );

      const history = (
        await as('owner').get(`/orders/${body.number}/history`).expect(200)
      ).body.items as {
        entityType: string;
        field: string;
        previousState: string | null;
        nextState: string;
        event: string | null;
        actor: { name: string } | null;
      }[];
      const summary = history.map((h) => [
        h.entityType,
        h.field,
        h.previousState,
        h.nextState,
        h.event,
        h.actor?.name ?? null,
      ]);
      expect(summary).toEqual(
        expect.arrayContaining([
          ['order', 'state', null, 'placed', null, null],
          ['order', 'payment_state', null, 'pending', null, null],
          ['shipment', 'state', null, 'pending', null, null],
          ['payment', 'state', null, 'completed', null, 'E2E florist'],
          ['order', 'payment_state', 'pending', 'paid', 'pay', 'E2E florist'],
          ['order', 'state', 'placed', 'completed', 'sell', 'E2E florist'],
          [
            'shipment',
            'state',
            'pending',
            'delivered',
            'hand_over',
            'E2E florist',
          ],
        ]),
      );

      // The staff list shows it, with no contact name.
      const list = await as('owner')
        .get(`/orders?locationId=${SHOP}&limit=200`)
        .expect(200);
      expect(list.body.items).toContainEqual(
        expect.objectContaining({
          number: body.number,
          channel: 'pos',
          contactName: null,
        }),
      );
    });

    it('sells by card', async () => {
      const v = await newVariant({ price: '5000' });
      await stock(v.id, SHOP, 5);
      const { body } = await sell(
        'florist',
        ticket(SHOP, [{ variantId: v.id, qty: 2 }], '10000', 'pos_card'),
      ).expect(201);
      expect(body).toMatchObject({
        state: 'completed',
        paymentState: 'paid',
        payment: { method: 'pos_card', amount: '10000' },
      });
    });

    it('sells a made_to_order bouquet from its components', async () => {
      const rose = await newVariant({ price: '1000' });
      const wrap = await newVariant({ price: '500' });
      const kit = await newVariant({ price: '4000' });
      await as('owner')
        .put(`/products/${kit.productId}/variants/${kit.id}/composition`, {
          kitType: 'made_to_order',
          components: [
            { variantId: rose.id, qty: 3 },
            { variantId: wrap.id, qty: 1 },
          ],
        })
        .expect(200);
      await stock(rose.id, SHOP, 10);
      await stock(wrap.id, SHOP, 4);

      const { body } = await sell(
        'florist',
        ticket(SHOP, [{ variantId: kit.id, qty: 2 }], '8000'),
      ).expect(201);

      expect(body.state).toBe('completed');
      expect(await physical(rose.id, SHOP)).toBe(4);
      expect(await physical(wrap.id, SHOP)).toBe(2);
      const owned = (
        await as('owner').get(`/orders/${body.number}`).expect(200)
      ).body;
      // 2 bouquets of 3 roses and 1 wrap, every piece costing 100: 800
      expect(owned.items[0]).toMatchObject({ unitCost: '400', cost: '800' });
    });

    it('refuses short stock with the ledger body and writes nothing', async () => {
      const v = await newVariant();
      await stock(v.id, SHOP, 2);
      const before = await orderCount(SHOP);
      const key = randomUUID();

      const { body } = await sell(
        'florist',
        ticket(SHOP, [{ variantId: v.id, qty: 3 }], '36000'),
        key,
      ).expect(409);

      expect(body).toMatchObject({
        code: 'insufficient_stock',
        items: [
          { variantId: v.id, locationId: SHOP, available: 2, requested: 3 },
        ],
      });
      expect(await orderCount(SHOP)).toBe(before);
      expect(await physical(v.id, SHOP)).toBe(2);
      expect(await withKey(key)).toHaveLength(0);
    });

    it('lets exactly one of two counter sales of the last piece win', async () => {
      const v = await newVariant();
      await stock(v.id, SHOP, 1);
      const one = ticket(SHOP, [{ variantId: v.id, qty: 1 }], '12000');

      const results = await Promise.all([
        sell('florist', one),
        sell('admin', one),
      ]);

      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        201, 409,
      ]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe(
        'insufficient_stock',
      );
      expect(await physical(v.id, SHOP)).toBe(0);
    });

    it('lets exactly one of a counter sale and an online order of the last piece win', async () => {
      const v = await newVariant();
      await stock(v.id, SHOP, 1);
      const cart = await http().post('/cart').send({ locationId: SHOP });
      const cartToken = cart.body.token as string;
      cartTokens.push(cartToken);
      await http()
        .put(`/cart/items/${v.id}`)
        .set('X-Cart-Token', cartToken)
        .send({ qty: 1 })
        .expect(200);

      const [counterSale, online] = await Promise.all([
        sell('florist', ticket(SHOP, [{ variantId: v.id, qty: 1 }], '12000')),
        http()
          .post('/orders')
          .set('X-Cart-Token', cartToken)
          .send({
            contact: { name: 'Olena', phone: '+380 44 000 00 00' },
            shipment: { method: 'pickup' },
            paymentMethod: 'in_store',
          }),
      ]);

      const wins = [counterSale.status === 201, online.status === 201];
      expect(wins.filter(Boolean)).toHaveLength(1);
      expect([counterSale.status, online.status]).toContain(409);
    });

    it('returns the same sale for a repeated key, whatever the body says', async () => {
      const v = await newVariant({ price: '2000' });
      await stock(v.id, SHOP, 10);
      const key = randomUUID();
      const first = await sell(
        'florist',
        ticket(SHOP, [{ variantId: v.id, qty: 2 }], '4000'),
        key,
      ).expect(201);

      const repeat = await sell(
        'florist',
        ticket(SHOP, [{ variantId: v.id, qty: 5 }], '10000', 'pos_card'),
        key,
      ).expect(201);

      expect(repeat.body).toEqual(first.body);
      expect(await physical(v.id, SHOP)).toBe(8);
      expect(await withKey(key)).toHaveLength(1);
    });

    it('makes one order of concurrent requests with the same key', async () => {
      const v = await newVariant({ price: '2000' });
      await stock(v.id, SHOP, 10);
      const key = randomUUID();
      const body = ticket(SHOP, [{ variantId: v.id, qty: 1 }], '2000');

      const results = await Promise.all(
        [1, 2, 3, 4].map(() => sell('florist', body, key)),
      );

      expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
      expect(new Set(results.map((r) => r.body.number)).size).toBe(1);
      expect(await physical(v.id, SHOP)).toBe(9);
      const keyed = await withKey(key);
      expect(keyed).toHaveLength(1);
      const paid = await db
        .select({ id: payments.id })
        .from(payments)
        .where(eq(payments.orderId, keyed[0]!.id));
      expect(paid).toHaveLength(1);
    });

    it('refuses a key already used at another store', async () => {
      const v = await newVariant({ price: '2000' });
      await stock(v.id, SHOP, 5);
      await stock(v.id, OTHER_SHOP, 5);
      const key = randomUUID();
      await sell(
        'owner',
        ticket(SHOP, [{ variantId: v.id, qty: 1 }], '2000'),
        key,
      ).expect(201);

      await sell(
        'owner',
        ticket(OTHER_SHOP, [{ variantId: v.id, qty: 1 }], '2000'),
        key,
      ).expect(409);

      expect(await physical(v.id, OTHER_SHOP)).toBe(5);
    });

    it('refuses a total that is not the one shown, with the new total', async () => {
      const v = await newVariant({ price: '2000' });
      await stock(v.id, SHOP, 5);
      const key = randomUUID();

      const wrong = await sell(
        'florist',
        ticket(SHOP, [{ variantId: v.id, qty: 2 }], '3999'),
        key,
      ).expect(409);
      expect(wrong.body).toMatchObject({
        statusCode: 409,
        code: 'pos_total_changed',
        total: '4000',
      });

      // A price changed after the ticket was built.
      await as('owner')
        .patch(`/products/${v.productId}/variants/${v.id}`, { price: '2500' })
        .expect(200);
      const stale = await sell(
        'florist',
        ticket(SHOP, [{ variantId: v.id, qty: 2 }], '4000'),
        key,
      ).expect(409);
      expect(stale.body).toMatchObject({
        code: 'pos_total_changed',
        total: '5000',
      });

      expect(await physical(v.id, SHOP)).toBe(5);
      expect(await withKey(key)).toHaveLength(0);
      // With the new total shown, the same key sells.
      await sell(
        'florist',
        ticket(SHOP, [{ variantId: v.id, qty: 2 }], '5000'),
        key,
      ).expect(201);
    });

    it('refuses variants the storefront does not sell, naming them', async () => {
      const draft = await newVariant({ status: 'draft' });
      const unpriced = await newVariant({ price: null });
      const fine = await newVariant();
      for (const v of [draft, unpriced, fine]) await stock(v.id, SHOP, 5);
      const unknown = randomUUID();

      const { body } = await sell(
        'florist',
        ticket(
          SHOP,
          [
            { variantId: draft.id, qty: 1 },
            { variantId: unpriced.id, qty: 1 },
            { variantId: fine.id, qty: 1 },
            { variantId: unknown, qty: 1 },
          ],
          '12000',
        ),
      ).expect(409);

      expect(body.message).toContain(draft.id);
      expect(body.message).toContain(unpriced.id);
      expect(body.message).toContain(unknown);
      expect(body.message).not.toContain(fine.id);
      expect(await physical(fine.id, SHOP)).toBe(5);
    });

    it('keeps a florist to their own store, and couriers out', async () => {
      const v = await newVariant();
      await stock(v.id, OTHER_SHOP, 3);
      const line = [{ variantId: v.id, qty: 1 }];

      await sell('florist', ticket(OTHER_SHOP, line, '12000')).expect(403);
      await sell('courier', ticket(SHOP, line, '12000')).expect(403);
      await http()
        .post('/pos/sales')
        .set('Idempotency-Key', randomUUID())
        .send(ticket(SHOP, line, '12000'))
        .expect(401);
      expect(await physical(v.id, OTHER_SHOP)).toBe(3);
    });

    it('answers 404 for a warehouse and an unknown store', async () => {
      const v = await newVariant();
      await stock(v.id, WAREHOUSE, 3);
      const line = [{ variantId: v.id, qty: 1 }];
      for (const id of [WAREHOUSE, randomUUID()]) {
        await sell('owner', ticket(id, line, '12000')).expect(404);
      }
      expect(await physical(v.id, WAREHOUSE)).toBe(3);
    });

    it('validates the key and the body', async () => {
      const v = await newVariant();
      const line = { variantId: v.id, qty: 1 };
      const good = ticket(SHOP, [line], '12000');
      await sell('florist', good, null).expect(400);
      await sell('florist', good, 'not-a-uuid').expect(400);
      await sell('florist', ticket(SHOP, [line, line], '24000')).expect(400);
      await sell('florist', ticket(SHOP, [], '0')).expect(400);
      await sell('florist', ticket(SHOP, [{ ...line, qty: 0 }], '0')).expect(
        400,
      );
      await sell('florist', ticket(SHOP, [{ ...line, qty: 1001 }], '1')).expect(
        400,
      );
      await sell('florist', { ...good, paymentMethod: 'online_card' }).expect(
        400,
      );
      await sell('florist', { ...good, expectedTotal: undefined }).expect(400);
    });

    it('leaves the data invariants intact', async () => {
      const mine = (
        await db
          .select({ id: orders.id })
          .from(orders)
          .where(inArray(orders.locationId, [SHOP, OTHER_SHOP]))
      ).map((o) => o.id);
      expect(mine.length).toBeGreaterThan(0);
      for (const name of [
        'pos_orders_are_completed_sales',
        'online_orders_have_contact',
        'order_state_matches_shipment',
        'order_payment_total_matches_payments',
        'state_changes_match_current',
        'state_changes_chain_continuous',
        'pos_payments_have_cash_operation',
      ]) {
        const invariant = INVARIANTS.find((i) => i.name === name)!;
        const result = await db.execute<Record<string, unknown>>(
          sql`select v.* from (${invariant.query}) v`,
        );
        const ours = result.rows.filter((r) =>
          [r.order_id, r.entity_id].some((x) => mine.includes(x as string)),
        );
        expect(ours, name).toEqual([]);
      }
      // Sale movements of our stores all come from orders of the right channel.
      const movementRows = await db.execute<{ movement_id: string }>(
        sql`select v.movement_id from (${
          INVARIANTS.find(
            (i) => i.name === 'sale_movements_match_order_channel',
          )!.query
        }) v
          join stock_movements m on m.id = v.movement_id
          where m.location_id in (${SHOP}, ${OTHER_SHOP})`,
      );
      expect(movementRows.rows).toEqual([]);
    });
  });

  describe('POST /pos/sales with custom bouquets (POS-04)', () => {
    type Bouquet = {
      name: string;
      qty: number;
      components: { variantId: string; qty: number }[];
    };
    const bouquetTicket = (
      expectedTotal: string,
      bouquets: Bouquet[],
      lines: Line[] = [],
    ) => ({
      locationId: SHOP,
      lines,
      bouquets,
      paymentMethod: 'pos_cash',
      expectedTotal,
      expectedCashDue: expectedTotal,
    });
    const sold = async (variantId: string) =>
      (
        await db
          .select({ qty: stockMovements.qty, type: stockMovements.type })
          .from(stockMovements)
          .where(
            and(
              eq(stockMovements.variantId, variantId),
              eq(stockMovements.locationId, SHOP),
              eq(stockMovements.type, 'sale_pos'),
            ),
          )
      ).reduce((sum, m) => sum - m.qty, 0);

    it('sells a plain line and a bouquet: components, snapshot prices, stock, FIFO cost', async () => {
      const rose = await newVariant({ price: '1000' });
      const green = await newVariant({ price: '500' });
      const ribbon = await newVariant({ price: '300' });
      await stock(rose.id, SHOP, 30);
      await stock(green.id, SHOP, 10);
      await stock(ribbon.id, SHOP, 5);

      // One bouquet: 7 roses + 2 greens = 8000; two bouquets = 16000; + ribbon.
      const { body } = await sell(
        'florist',
        bouquetTicket(
          '16300',
          [
            {
              name: '  Red wedding  ',
              qty: 2,
              components: [
                { variantId: rose.id, qty: 7 },
                { variantId: green.id, qty: 2 },
              ],
            },
          ],
          [{ variantId: ribbon.id, qty: 1 }],
        ),
      ).expect(201);

      expect(body).toMatchObject({
        state: 'completed',
        paymentState: 'paid',
        itemTotal: '16300',
        total: '16300',
      });
      expect(body.items).toHaveLength(2);
      const plain = body.items.find(
        (i: { kind: string }) => i.kind === 'variant',
      );
      const bouquet = body.items.find(
        (i: { kind: string }) => i.kind === 'custom_bouquet',
      );
      expect(plain).toMatchObject({
        variantId: ribbon.id,
        sku: ribbon.sku,
        components: [],
      });
      expect(bouquet).toMatchObject({
        kind: 'custom_bouquet',
        variantId: null,
        sku: null,
        productName: 'Red wedding',
        qty: 2,
        unitPrice: '8000',
        amount: '16000',
        total: '16000',
      });
      expect(bouquet.components).toHaveLength(2);
      expect(bouquet.components).toEqual(
        expect.arrayContaining([
          {
            variantId: rose.id,
            productName: rose.name,
            sku: rose.sku,
            qty: 7,
            unitPrice: '1000',
          },
          {
            variantId: green.id,
            productName: green.name,
            sku: green.sku,
            qty: 2,
            unitPrice: '500',
          },
        ]),
      );

      // line qty x component qty went out through sale_pos movements
      expect(await physical(rose.id, SHOP)).toBe(30 - 14);
      expect(await physical(green.id, SHOP)).toBe(10 - 4);
      expect(await physical(ribbon.id, SHOP)).toBe(4);
      expect(await sold(rose.id)).toBe(14);
      expect(await sold(green.id)).toBe(4);

      // FIFO cost of the bouquet line: 18 pieces at 100.
      const owned = (
        await as('owner').get(`/orders/${body.number}`).expect(200)
      ).body;
      const ownedBouquet = owned.items.find(
        (i: { kind: string }) => i.kind === 'custom_bouquet',
      );
      expect(ownedBouquet).toMatchObject({ unitCost: '900', cost: '1800' });
      expect(ownedBouquet.components).toHaveLength(2);

      for (const name of [
        'custom_bouquet_lines_match_components',
        'custom_bouquets_only_at_pos',
        'custom_bouquet_movements_match_components',
        'order_totals_match_rows',
      ]) {
        const invariant = INVARIANTS.find((i) => i.name === name)!;
        const result = await db.execute<Record<string, unknown>>(
          sql`select v.* from (${invariant.query}) v`,
        );
        expect(
          result.rows.filter((r) => r.order_id === body.id),
          name,
        ).toEqual([]);
      }
    });

    it('sums the demand of a variant over a line and a bouquet: 409 beyond the free stock', async () => {
      const rose = await newVariant({ price: '1000' });
      await stock(rose.id, SHOP, 10);
      const before = await orderCount(SHOP);
      const key = randomUUID();

      const { body } = await sell(
        'florist',
        bouquetTicket(
          '14000',
          [
            {
              name: 'Roses',
              qty: 1,
              components: [{ variantId: rose.id, qty: 8 }],
            },
          ],
          [{ variantId: rose.id, qty: 6 }],
        ),
        key,
      ).expect(409);

      expect(body).toMatchObject({
        code: 'insufficient_stock',
        items: [
          {
            variantId: rose.id,
            locationId: SHOP,
            available: 10,
            requested: 14,
          },
        ],
      });
      expect(await orderCount(SHOP)).toBe(before);
      expect(await physical(rose.id, SHOP)).toBe(10);
      expect(await withKey(key)).toHaveLength(0);
    });

    it('refuses a kit, an unpriced and a hidden component, naming them', async () => {
      const rose = await newVariant({ price: '1000' });
      const kit = await newVariant({ price: '4000' });
      await as('owner')
        .put(`/products/${kit.productId}/variants/${kit.id}/composition`, {
          kitType: 'made_to_order',
          components: [{ variantId: rose.id, qty: 3 }],
        })
        .expect(200);
      const unpriced = await newVariant({ price: null });
      const hidden = await newVariant({ status: 'draft' });
      for (const v of [rose, unpriced, hidden]) await stock(v.id, SHOP, 20);

      for (const bad of [kit, unpriced, hidden]) {
        const { body } = await sell(
          'florist',
          bouquetTicket('0', [
            {
              name: 'Bad',
              qty: 1,
              components: [
                { variantId: rose.id, qty: 1 },
                { variantId: bad.id, qty: 1 },
              ],
            },
          ]),
        ).expect(409);
        expect(body.message).toContain(bad.id);
        expect(body.message).not.toContain(rose.id);
      }
      expect(await physical(rose.id, SHOP)).toBe(20);
    });

    it('validates the ticket: no components, a component twice, nothing, too many', async () => {
      const rose = await newVariant();
      await stock(rose.id, SHOP, 20);
      const component = { variantId: rose.id, qty: 1 };
      const bad = (body: object) => sell('florist', body).expect(400);

      await bad(
        bouquetTicket('1', [{ name: 'Empty', qty: 1, components: [] }]),
      );
      await bad(
        bouquetTicket('1', [
          { name: 'Twice', qty: 1, components: [component, component] },
        ]),
      );
      await bad(bouquetTicket('0', []));
      await bad(
        bouquetTicket('1', [{ name: ' ', qty: 1, components: [component] }]),
      );
      const lines = Array.from({ length: 90 }, () => ({
        variantId: randomUUID(),
        qty: 1,
      }));
      const bouquets = Array.from({ length: 11 }, (_, i) => ({
        name: `B${i}`,
        qty: 1,
        components: [component],
      }));
      await bad(bouquetTicket('1', bouquets, lines));
      expect(await physical(rose.id, SHOP)).toBe(20);
    });

    it('refuses a changed component price with pos_total_changed', async () => {
      const rose = await newVariant({ price: '1000' });
      await stock(rose.id, SHOP, 20);
      const key = randomUUID();
      const bouquets = [
        {
          name: 'Roses',
          qty: 1,
          components: [{ variantId: rose.id, qty: 5 }],
        },
      ];
      await as('owner')
        .patch(`/products/${rose.productId}/variants/${rose.id}`, {
          price: '1200',
        })
        .expect(200);

      const { body } = await sell(
        'florist',
        bouquetTicket('5000', bouquets),
        key,
      ).expect(409);

      expect(body).toMatchObject({ code: 'pos_total_changed', total: '6000' });
      expect(await physical(rose.id, SHOP)).toBe(20);
      expect(await withKey(key)).toHaveLength(0);
    });

    it('returns the same sale with the bouquet for a repeated key', async () => {
      const rose = await newVariant({ price: '1000' });
      await stock(rose.id, SHOP, 20);
      const key = randomUUID();
      const bouquets = [
        { name: 'Roses', qty: 1, components: [{ variantId: rose.id, qty: 5 }] },
      ];
      const first = await sell(
        'florist',
        bouquetTicket('5000', bouquets),
        key,
      ).expect(201);
      const repeat = await sell(
        'florist',
        bouquetTicket('5000', bouquets),
        key,
      ).expect(201);

      expect(repeat.body).toEqual(first.body);
      expect(repeat.body.items[0].components).toHaveLength(1);
      expect(await physical(rose.id, SHOP)).toBe(15);
    });
  });

  describe('GET /pos/locations/:locationId/products', () => {
    const search = (who: string, locationId: string, query = '') =>
      as(who).get(`/pos/locations/${locationId}/products${query}`);
    const idsOf = (items: { variantId: string }[]) =>
      items.map((i) => i.variantId);

    const make = async (
      tag: string,
      name: string,
      price: string | null,
      status: 'active' | 'draft' = 'active',
    ) => {
      const id = unique();
      const { body } = await as('owner')
        .post('/products', {
          name: `${tag} ${name}`,
          slug: id,
          sku: `${id}-SKU`,
          ...(price ? { price } : {}),
        })
        .expect(201);
      if (status === 'active') {
        await as('owner')
          .patch(`/products/${body.id}`, { status: 'active' })
          .expect(200);
      }
      return {
        id: body.variants[0].id as string,
        productId: body.id as string,
        sku: body.variants[0].sku as string,
      };
    };

    it('lists priced storefront variants with the availability of the store', async () => {
      const tag = unique();
      const rose = await make(tag, 'Rose', '12000');
      const tulip = await make(tag, 'Tulip', '4550');
      await make(tag, 'Draft', '1000', 'draft');
      await make(tag, 'Unpriced', null);
      await stock(rose.id, SHOP, 7);

      const { body } = await search('florist', SHOP, `?q=${tag}`).expect(200);

      expect(body.nextCursor).toBeNull();
      // Newest variants first.
      expect(idsOf(body.items)).toEqual([tulip.id, rose.id]);
      expect(body.items[1]).toMatchObject({
        variantId: rose.id,
        productName: `${tag} Rose`,
        label: [],
        sku: rose.sku,
        unitPrice: '12000',
        kitType: 'none',
        availableQty: 7,
      });
      expect(body.items[0]).toMatchObject({
        unitPrice: '4550',
        availableQty: 0,
      });
    });

    it('matches the product name or the SKU, case-insensitively', async () => {
      const a = await newVariant();
      const b = await newVariant();

      const byName = await search(
        'florist',
        SHOP,
        `?q=${a.name.toUpperCase()}`,
      ).expect(200);
      expect(idsOf(byName.body.items)).toEqual([a.id]);

      const bySku = await search(
        'florist',
        SHOP,
        `?q=${b.sku.toLowerCase()}`,
      ).expect(200);
      expect(idsOf(bySku.body.items)).toEqual([b.id]);

      const none = await search('florist', SHOP, `?q=${TAG}-nothing`).expect(
        200,
      );
      expect(none.body.items).toEqual([]);
      // A wildcard in the term is a literal character.
      const wildcard = await search('florist', SHOP, '?q=%25').expect(200);
      expect(wildcard.body.items).toEqual([]);
    });

    it('computes a made_to_order bouquet from its components', async () => {
      const rose = await newVariant({ price: '1000' });
      const kit = await newVariant({ price: '4000' });
      await as('owner')
        .put(`/products/${kit.productId}/variants/${kit.id}/composition`, {
          kitType: 'made_to_order',
          components: [{ variantId: rose.id, qty: 3 }],
        })
        .expect(200);
      await stock(rose.id, SHOP, 10);

      const { body } = await search('florist', SHOP, `?q=${kit.sku}`).expect(
        200,
      );
      expect(body.items).toHaveLength(1);
      expect(body.items[0]).toMatchObject({
        kitType: 'made_to_order',
        availableQty: 3,
      });
    });

    it('lists no kits with kitType=none and only kits with made_to_order', async () => {
      const tag = unique();
      const rose = await make(tag, 'rose', '1000');
      const kit = await make(tag, 'kit', '4000');
      await as('owner')
        .put(`/products/${kit.productId}/variants/${kit.id}/composition`, {
          kitType: 'made_to_order',
          components: [{ variantId: rose.id, qty: 3 }],
        })
        .expect(200);

      const none = await search(
        'florist',
        SHOP,
        `?q=${tag}&kitType=none`,
      ).expect(200);
      expect(idsOf(none.body.items)).toEqual([rose.id]);
      const kits = await search(
        'florist',
        SHOP,
        `?q=${tag}&kitType=made_to_order`,
      ).expect(200);
      expect(idsOf(kits.body.items)).toEqual([kit.id]);
      await search('florist', SHOP, '?kitType=bundle').expect(400);
    });

    it('pages with a cursor', async () => {
      const tag = unique();
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        ids.push((await make(tag, `item ${i}`, '1000')).id);
      }

      const first = await search('florist', SHOP, `?q=${tag}&limit=2`).expect(
        200,
      );
      expect(first.body.items).toHaveLength(2);
      expect(first.body.nextCursor).not.toBeNull();
      const second = await search(
        'florist',
        SHOP,
        `?q=${tag}&limit=2&cursor=${first.body.nextCursor}`,
      ).expect(200);
      expect(second.body.items).toHaveLength(1);
      expect(second.body.nextCursor).toBeNull();
      expect([...idsOf(first.body.items), ...idsOf(second.body.items)]).toEqual(
        [...ids].reverse(),
      );
    });

    it('checks the store and the permission', async () => {
      await search('florist', OTHER_SHOP).expect(403);
      await search('courier', SHOP).expect(403);
      await search('owner', WAREHOUSE).expect(404);
      await search('owner', randomUUID()).expect(404);
      await search('florist', SHOP, '?limit=0').expect(400);
      await search('florist', SHOP, '?cursor=nope').expect(400);
      await http().get(`/pos/locations/${SHOP}/products`).expect(401);
    });
  });
});
