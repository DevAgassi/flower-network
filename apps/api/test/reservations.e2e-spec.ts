// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray, like, or } from 'drizzle-orm';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { payments } from '../src/payments/payments.schema.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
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
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import { PickupExpiry } from '../src/orders/pickup-expiry.service.js';
import { purgeStock, receiveStock } from './stock-helpers.js';
import { payOrder, withPayment } from './payment-helpers.js';

/** Every slug, SKU and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

const contact = { name: 'Olena Test', phone: '+380 44 000 00 00' };
const pickup = { method: 'pickup' };
const courier = {
  method: 'courier',
  address: 'Khreshchatyk 1, apt 5, Kyiv',
  latitude: 50.46,
  longitude: 30.52,
};

describe('Stock reservations (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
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
      email: `e2e-reservations-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    sessions[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  const newVariant = async (price = '12000') => {
    const id = unique();
    const { body } = await as('owner')
      .post('/products', { name: `Flower ${id}`, slug: id, sku: id, price })
      .expect(201);
    await as('owner')
      .patch(`/products/${body.id}`, { status: 'active' })
      .expect(200);
    return { id: body.variants[0].id as string, productId: body.id as string };
  };

  const receive = (variantId: string, qty: number, unitCost = 100n) =>
    receiveStock(db, app.get(StockLedger), SHOP, variantId, qty, unitCost);

  const stockRow = async (variantId: string) => {
    const [row] = await db
      .select()
      .from(locationStocks)
      .where(
        and(
          eq(locationStocks.locationId, SHOP),
          eq(locationStocks.variantId, variantId),
        ),
      );
    return row;
  };

  const filledCart = async (
    lines: { variantId: string; qty: number }[],
  ): Promise<string> => {
    const { body } = await http()
      .post('/cart')
      .send({ locationId: SHOP })
      .expect(201);
    const token = body.token as string;
    cartTokens.push(token);
    for (const line of lines) {
      await http()
        .put(`/cart/items/${line.variantId}`)
        .set('X-Cart-Token', token)
        .send({ qty: line.qty })
        .expect(200);
    }
    return token;
  };

  const place = (
    cartToken: string,
    shipment: object = pickup,
    paymentMethod?: 'online' | 'in_store',
  ) =>
    http()
      .post('/orders')
      .set('X-Cart-Token', cartToken)
      .send(
        withPayment({
          contact,
          shipment,
          ...(paymentMethod ? { paymentMethod } : {}),
        }),
      );

  const orderId = async (number: string) =>
    (await db.select().from(orders).where(eq(orders.number, number)))[0]!.id;
  const reservationsOf = async (number: string) =>
    db
      .select()
      .from(stockReservations)
      .where(eq(stockReservations.sourceId, await orderId(number)));
  const send = (number: string, event: string) =>
    as('florist').post(`/orders/${number}/transitions`, { event });
  const availableAt = async (variantId: string) => {
    const { body } = await http()
      .get(`/availability?variantIds=${variantId}`)
      .expect(200);
    return (
      body.items[0].locations.find(
        (l: { locationId: string }) => l.locationId === SHOP,
      )?.availableQty ?? 0
    );
  };
  /** Places a pickup order of `qty` pieces of `variantId`; returns its number. */
  const placed = async (
    variantId: string,
    qty: number,
    shipment?: object,
    paymentMethod?: 'online' | 'in_store',
  ) => {
    const { body } = await place(
      await filledCart([{ variantId, qty }]),
      shipment,
      paymentMethod,
    ).expect(201);
    // An online order is paid first; that confirms it (a pickup paid in the
    // store is confirmed at placement, but only a paid order can be completed
    // (POS-05), so the pickup that is completed below pays online).
    if (body.order.paymentMethod === 'online') {
      await payOrder(app.getHttpServer(), body.token).expect(201);
    }
    return body.order.number as string;
  };
  const readyOrder = async (number: string) => {
    await send(number, 'start_assembly').expect(200);
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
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
    await staff('owner', 'owner', []);
    await staff('florist', 'florist', [SHOP]);
    await as('owner')
      .put(`/locations/${SHOP}/delivery-zones`, {
        zones: [{ radiusM: 5000, cost: '0' }],
      })
      .expect(200);
  });

  afterAll(async () => {
    if (!app) return;
    if (SHOP) {
      const ours = (
        await db
          .select({ id: orders.id })
          .from(orders)
          .where(eq(orders.locationId, SHOP))
      ).map((o) => o.id);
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
    }
    if (cartTokens.length) {
      await db
        .delete(carts)
        .where(inArray(carts.tokenHash, cartTokens.map(hashCartToken)));
    }
    if (SHOP) await purgeStock(db, [SHOP]);
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    if (userIds.length)
      await db.delete(users).where(inArray(users.id, userIds));
    if (SHOP) {
      await db.delete(deliveryZones).where(eq(deliveryZones.locationId, SHOP));
      await db.delete(locations).where(eq(locations.id, SHOP));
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
          .delete(variantComponents)
          .where(
            or(
              inArray(variantComponents.kitVariantId, variantIds),
              inArray(variantComponents.componentVariantId, variantIds),
            ),
          );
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

  it('reserves the pieces when the order is placed', async () => {
    const rose = await newVariant();
    await receive(rose.id, 10);
    expect(await availableAt(rose.id)).toBe(10);
    const number = await placed(rose.id, 3);
    expect(await stockRow(rose.id)).toMatchObject({
      physicalQty: 10,
      reservedQty: 3,
    });
    expect(await availableAt(rose.id)).toBe(7);
    const rows = await reservationsOf(number);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      variantId: rose.id,
      qty: 3,
      state: 'active',
      sourceType: 'order',
      closedAt: null,
    });
  });

  it('refuses a shortage with 409 and writes nothing', async () => {
    const rose = await newVariant();
    await receive(rose.id, 5);
    // The second cart is filled while stock is free, then the first order takes it.
    const first = await filledCart([{ variantId: rose.id, qty: 3 }]);
    const second = await filledCart([{ variantId: rose.id, qty: 3 }]);
    await place(first).expect(201);
    const refused = await place(second).expect(409);
    // The cart re-check sees the reserved pieces first; the ledger's own
    // 409 (body `insufficient_stock`) is the race case of the next test.
    expect(refused.body.message).toContain('insufficient_stock');
    expect(await stockRow(rose.id)).toMatchObject({ reservedQty: 3 });
    const kept = await http()
      .get('/cart')
      .set('X-Cart-Token', second)
      .expect(200);
    expect(kept.body.items).toHaveLength(1);
    const lines = await db
      .select({ id: orderItems.id })
      .from(orderItems)
      .where(eq(orderItems.variantId, rose.id));
    expect(lines).toHaveLength(1);
  });

  it('lets exactly one of two concurrent orders for the last piece through', async () => {
    const rose = await newVariant();
    await receive(rose.id, 1);
    const [a, b] = await Promise.all([
      filledCart([{ variantId: rose.id, qty: 1 }]),
      filledCart([{ variantId: rose.id, qty: 1 }]),
    ]);
    const results = await Promise.all([place(a), place(b)]);
    expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
      201, 409,
    ]);
    expect(await stockRow(rose.id)).toMatchObject({
      physicalQty: 1,
      reservedQty: 1,
    });
    // The loser is refused by the reservation under the row lock, or, when
    // the winner committed before its checkout read, by the cart re-check.
    const loser = results.find((r) => r.status === 409)!;
    const loserToken = results[0] === loser ? a : b;
    if (loser.body.code === 'insufficient_stock') {
      expect(loser.body).toMatchObject({
        message: 'Insufficient stock',
        items: [
          {
            locationId: SHOP,
            variantId: rose.id,
            available: 0,
            requested: 1,
          },
        ],
      });
    } else {
      expect(loser.body.message).toContain(`insufficient_stock (${rose.id})`);
    }
    // Nothing of the loser was written: its cart is kept, one reservation.
    const [kept] = await db
      .select({ id: carts.id })
      .from(carts)
      .where(eq(carts.tokenHash, hashCartToken(loserToken)));
    expect(kept).toBeDefined();
    const held = await db
      .select()
      .from(stockReservations)
      .where(eq(stockReservations.variantId, rose.id));
    expect(held).toHaveLength(1);
  });

  it('reserves the components of a made-to-order kit', async () => {
    const rose = await newVariant();
    const wrap = await newVariant();
    const kit = await newVariant();
    await as('owner')
      .put(`/products/${kit.productId}/variants/${kit.id}/composition`, {
        kitType: 'made_to_order',
        components: [
          { variantId: rose.id, qty: 3 },
          { variantId: wrap.id, qty: 1 },
        ],
      })
      .expect(200);
    await receive(rose.id, 10);
    await receive(wrap.id, 4);
    expect(await availableAt(kit.id)).toBe(3);
    const number = await placed(kit.id, 2);
    expect(await stockRow(rose.id)).toMatchObject({ reservedQty: 6 });
    expect(await stockRow(wrap.id)).toMatchObject({ reservedQty: 2 });
    expect(await stockRow(kit.id)).toBeUndefined();
    const rows = await reservationsOf(number);
    const held = new Map(rows.map((r) => [r.variantId, r.qty]));
    expect(rows).toHaveLength(2);
    expect(held.get(rose.id)).toBe(6);
    expect(held.get(wrap.id)).toBe(2);
    expect(await availableAt(kit.id)).toBe(1);
  });

  it('gives the pieces back on cancel', async () => {
    const rose = await newVariant();
    await receive(rose.id, 4);
    const number = await placed(rose.id, 2);
    await as('owner').post(`/orders/${number}/cancel`).expect(200);
    expect(await stockRow(rose.id)).toMatchObject({
      physicalQty: 4,
      reservedQty: 0,
    });
    expect(await availableAt(rose.id)).toBe(4);
    const rows = await reservationsOf(number);
    expect(rows[0]).toMatchObject({ state: 'released' });
    expect(rows[0]!.closedAt).not.toBeNull();
    // A second cancel changes nothing.
    await as('owner').post(`/orders/${number}/cancel`).expect(409);
    expect(await stockRow(rose.id)).toMatchObject({ reservedQty: 0 });
  });

  it('sets the pickup deadline at mark_ready and expires the order after it', async () => {
    await as('owner')
      .patch(`/locations/${SHOP}`, { pickupHoldHours: 2 })
      .expect(200);
    try {
      const rose = await newVariant();
      await receive(rose.id, 3);
      const number = await placed(rose.id, 2);
      const before = await as('owner').get(`/orders/${number}`).expect(200);
      expect(before.body.pickupExpiresAt).toBeNull();
      await readyOrder(number);
      const ready = await send(number, 'mark_ready').expect(200);
      const deadline = new Date(ready.body.pickupExpiresAt).getTime();
      const hours = (deadline - Date.now()) / 3_600_000;
      expect(hours).toBeGreaterThan(1.9);
      expect(hours).toBeLessThanOrEqual(2);

      // Not yet due: the sweep leaves it alone.
      await app.get(PickupExpiry).expireDue(new Date());
      expect((await as('owner').get(`/orders/${number}`)).body.state).toBe(
        'ready_for_pickup',
      );

      await db
        .update(orders)
        .set({
          pickupExpiresAt: new Date(Date.now() - 60_000),
          pickupReminderAt: null,
        })
        .where(eq(orders.number, number));
      expect(await app.get(PickupExpiry).expireDue(new Date())).toBe(1);
      const expired = await as('owner').get(`/orders/${number}`).expect(200);
      expect(expired.body.state).toBe('pickup_expired');
      expect(await stockRow(rose.id)).toMatchObject({
        physicalQty: 3,
        reservedQty: 0,
      });
      expect((await reservationsOf(number))[0]).toMatchObject({
        state: 'released',
      });
    } finally {
      await as('owner')
        .patch(`/locations/${SHOP}`, { pickupHoldHours: 24 })
        .expect(200);
    }
  });

  it('posts the sale and fills the cost when a pickup order is completed', async () => {
    const rose = await newVariant();
    await receive(rose.id, 5, 101n);
    const number = await placed(rose.id, 3, undefined, 'online');
    await readyOrder(number);
    await send(number, 'mark_ready').expect(200);
    await send(number, 'complete').expect(200);

    expect(await stockRow(rose.id)).toMatchObject({
      physicalQty: 2,
      reservedQty: 0,
    });
    const sales = await db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.sourceId, await orderId(number)));
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({
      type: 'sale_online',
      qty: -3,
      variantId: rose.id,
    });
    expect((await reservationsOf(number))[0]).toMatchObject({
      state: 'consumed',
    });
    const view = await as('owner').get(`/orders/${number}`).expect(200);
    expect(view.body.items[0]).toMatchObject({ cost: '303', unitCost: '101' });
  });

  it('posts a courier sale at dispatch and nothing more at complete', async () => {
    const rose = await newVariant();
    await receive(rose.id, 4, 250n);
    const number = await placed(rose.id, 2, courier);
    await readyOrder(number);
    await send(number, 'dispatch').expect(200);
    expect(await stockRow(rose.id)).toMatchObject({
      physicalQty: 2,
      reservedQty: 0,
    });
    const id = await orderId(number);
    const sold = () =>
      db.select().from(stockMovements).where(eq(stockMovements.sourceId, id));
    expect(await sold()).toHaveLength(1);
    const view = await as('owner').get(`/orders/${number}`).expect(200);
    expect(view.body.items[0]).toMatchObject({ cost: '500', unitCost: '250' });

    await send(number, 'complete').expect(200);
    expect(await sold()).toHaveLength(1);
    expect(await stockRow(rose.id)).toMatchObject({
      physicalQty: 2,
      reservedQty: 0,
    });
  });
});
