// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like } from 'drizzle-orm';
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
} from '../src/catalog/catalog.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import {
  deliverySchedule,
  deliverySlots,
  deliveryZones,
  shipments,
  shippingRates,
} from '../src/fulfillment/fulfillment.schema.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { locationStocks } from '../src/inventory/inventory.schema.js';
import { purgeStock } from './stock-helpers.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';
import {
  orderAdjustments,
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import { withPayment } from './payment-helpers.js';

/** Every slug, SKU and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

const STORE_POINT = { latitude: 50.45, longitude: 30.52 };
const contact = { name: 'Olena Test', phone: '+380 44 000 00 00' };
/** About 1 km north of the store: inside the zone below. */
const courier = (slotStart?: string) => ({
  method: 'courier',
  address: 'Test avenue 1',
  latitude: STORE_POINT.latitude + 1 / 111.19508,
  longitude: STORE_POINT.longitude,
  ...(slotStart ? { slotStart } : {}),
});

/** Every day: 10:00-12:00 takes 2 orders, 14:00-16:00 takes 1. */
const WINDOWS = [1, 2, 3, 4, 5, 6, 7].flatMap((weekday) => [
  { weekday, startsAt: '10:00', endsAt: '12:00', capacity: 2 },
  { weekday, startsAt: '14:00', endsAt: '16:00', capacity: 1 },
]);

interface SlotView {
  startsAt: string;
  endsAt: string;
  capacity: number;
  booked: number;
  overridden: boolean;
  available: boolean;
}

describe('Delivery slots (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let PLAIN: string;
  let WAREHOUSE: string;
  let rose: string;
  let counter = 0;
  const cartTokens: string[] = [];
  const userIds: string[] = [];
  const sessions: Record<string, string> = {};

  const unique = () => `${TAG}-${++counter}`;
  const http = () => request(app.getHttpServer());
  const auth = (who: string) => `Bearer ${sessions[who]}`;
  const scheduleUrl = (id: string) => `/locations/${id}/delivery-schedule`;
  const slotsUrl = (id: string) => `/locations/${id}/delivery-slots`;
  const putSchedule = (who: string, id: string, windows: object[]) =>
    http()
      .put(scheduleUrl(id))
      .set('Authorization', auth(who))
      .send({ windows });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-slots-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    sessions[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  const cart = async (locationId: string): Promise<string> => {
    const { body } = await http()
      .post('/cart')
      .send({ locationId })
      .expect(201);
    const token = body.token as string;
    cartTokens.push(token);
    await http()
      .put(`/cart/items/${rose}`)
      .set('X-Cart-Token', token)
      .send({ qty: 1 })
      .expect(200);
    return token;
  };

  const place = (token: string, shipment: object) =>
    http()
      .post('/orders')
      .set('X-Cart-Token', token)
      .send(withPayment({ contact, shipment }));

  /** Staff view of the store's slots. */
  const listed = async (): Promise<SlotView[]> =>
    (
      await http()
        .get(slotsUrl(SHOP))
        .set('Authorization', auth('florist'))
        .expect(200)
    ).body.slots;

  const slotAt = async (startsAt: string): Promise<SlotView> =>
    (await listed()).find((s) => s.startsAt === startsAt)!;

  /** Slots at least a day ahead, so the lead time never interferes. */
  const farSlots = async (capacity: number): Promise<string[]> => {
    const horizon = Date.now() + 26 * 3_600_000;
    return (await listed())
      .filter(
        (s) => s.capacity === capacity && Date.parse(s.startsAt) > horizon,
      )
      .map((s) => s.startsAt);
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);

    const directory = app.get(LocationsService);
    const store = (suffix: string) =>
      directory.create({
        name: `${TAG} ${suffix}`,
        kind: 'store',
        address: 'Test street 1',
        ...STORE_POINT,
        hours: [],
      });
    SHOP = (await store('shop')).id;
    PLAIN = (await store('plain')).id;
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

    const id = unique();
    const { body } = await http()
      .post('/products')
      .set('Authorization', auth('owner'))
      .send({ name: `Rose ${id}`, slug: id, sku: id, price: '12000' })
      .expect(201);
    await http()
      .patch(`/products/${body.id}`)
      .set('Authorization', auth('owner'))
      .send({ status: 'active' })
      .expect(200);
    rose = body.variants[0].id as string;
    await db.insert(locationStocks).values(
      [SHOP, PLAIN].map((locationId) => ({
        variantId: rose,
        locationId,
        physicalQty: 100,
      })),
    );
    for (const id of [SHOP, PLAIN]) {
      await http()
        .put(`/locations/${id}/delivery-zones`)
        .set('Authorization', auth('admin'))
        .send({ zones: [{ radiusM: 7000, cost: '10000' }] })
        .expect(200);
    }
  });

  afterAll(async () => {
    if (!app) return;
    const locationIds = [SHOP, PLAIN, WAREHOUSE].filter(Boolean);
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
      await db
        .delete(deliverySlots)
        .where(inArray(deliverySlots.locationId, locationIds));
      await db
        .delete(deliverySchedule)
        .where(inArray(deliverySchedule.locationId, locationIds));
      await db
        .delete(deliveryZones)
        .where(inArray(deliveryZones.locationId, locationIds));
    }
    if (cartTokens.length) {
      await db
        .delete(carts)
        .where(inArray(carts.tokenHash, cartTokens.map(hashCartToken)));
    }
    if (locationIds.length) {
      await purgeStock(db, locationIds);
    }
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    if (userIds.length)
      await db.delete(users).where(inArray(users.id, userIds));
    if (locationIds.length) {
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

  describe('schedule', () => {
    it('starts empty and replaces the set, ordered by weekday and start', async () => {
      const empty = await http()
        .get(scheduleUrl(SHOP))
        .set('Authorization', auth('florist'))
        .expect(200);
      expect(empty.body).toEqual({ locationId: SHOP, windows: [] });

      const { body } = await putSchedule('admin', SHOP, [
        { weekday: 2, startsAt: '14:00', endsAt: '16:00', capacity: 1 },
        { weekday: 2, startsAt: '10:00', endsAt: '12:00', capacity: 2 },
        { weekday: 1, startsAt: '10:00', endsAt: '12:00', capacity: 2 },
      ]).expect(200);
      expect(
        body.windows.map(
          (w: { weekday: number; startsAt: string }) =>
            `${w.weekday} ${w.startsAt}`,
        ),
      ).toEqual(['1 10:00', '2 10:00', '2 14:00']);

      await putSchedule('admin', SHOP, WINDOWS).expect(200);
      const again = await putSchedule('owner', SHOP, WINDOWS).expect(200);
      expect(again.body.windows).toHaveLength(14);
    });

    it('rejects overlap, reversed times, bad times and capacity', async () => {
      const window = { weekday: 1, startsAt: '10:00', endsAt: '12:00' };
      const bad = [
        [
          { ...window, capacity: 1 },
          { ...window, startsAt: '11:00', endsAt: '13:00', capacity: 1 },
        ],
        [{ ...window, startsAt: '12:00', endsAt: '10:00', capacity: 1 }],
        [{ ...window, startsAt: '25:00', capacity: 1 }],
        [{ ...window, capacity: 0 }],
        [{ ...window, capacity: 1001 }],
        [{ ...window, weekday: 8, capacity: 1 }],
      ];
      for (const windows of bad) {
        await putSchedule('admin', SHOP, windows).expect(400);
      }
      // Touching windows are fine.
      await putSchedule('admin', SHOP, [
        { ...window, capacity: 1 },
        { ...window, startsAt: '12:00', endsAt: '13:00', capacity: 1 },
      ]).expect(200);
      await putSchedule('admin', SHOP, WINDOWS).expect(200);
    });

    it('is staff-only: the florist reads, only locations:manage replaces', async () => {
      await putSchedule('florist', SHOP, []).expect(403);
      await http().get(scheduleUrl(SHOP)).expect(401);
      await http().get(slotsUrl(SHOP)).expect(401);
    });

    it('answers 404 for an unknown location and 409 for a warehouse', async () => {
      await putSchedule('admin', randomUUID(), WINDOWS).expect(404);
      await http()
        .get(slotsUrl(randomUUID()))
        .set('Authorization', auth('owner'))
        .expect(404);
      await putSchedule('admin', WAREHOUSE, WINDOWS).expect(409);
    });
  });

  describe('listing', () => {
    it('lists 14 days, none within the lead time, in time order', async () => {
      const slots = await listed();
      expect(slots.length).toBeGreaterThanOrEqual(26);
      expect(slots.length).toBeLessThanOrEqual(28);
      const times = slots.map((s) => Date.parse(s.startsAt));
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(times[0]).toBeGreaterThanOrEqual(Date.now() + 59 * 60_000);
      expect(Math.max(...times)).toBeLessThan(Date.now() + 15 * 86_400_000);
      for (const s of slots) {
        expect(s).toMatchObject({ booked: 0, overridden: false });
        expect(s.available).toBe(true);
      }
    });

    it('lists nothing for a store without a schedule', async () => {
      const { body } = await http()
        .get(slotsUrl(PLAIN))
        .set('Authorization', auth('owner'))
        .expect(200);
      expect(body).toEqual({ locationId: PLAIN, slots: [] });
    });

    it('shows the public cart list without capacity or booked', async () => {
      const token = await cart(SHOP);
      const { body } = await http()
        .get('/cart/delivery-slots')
        .set('X-Cart-Token', token)
        .expect(200);
      expect(body.slots.length).toBeGreaterThanOrEqual(26);
      expect(body.slots[0]).toEqual({
        startsAt: expect.any(String),
        endsAt: expect.any(String),
        available: true,
      });
      const plain = await http()
        .get('/cart/delivery-slots')
        .set('X-Cart-Token', await cart(PLAIN))
        .expect(200);
      expect(plain.body).toEqual({ slots: [] });
      await http().get('/cart/delivery-slots').expect(400);
    });
  });

  describe('placing orders', () => {
    it('refuses a courier order without a slot, with an unknown one, or a past one', async () => {
      const token = await cart(SHOP);
      await place(token, courier()).expect(409);
      const [first] = await farSlots(2);
      const odd = new Date(Date.parse(first!) + 30 * 60_000).toISOString();
      await place(token, courier(odd)).expect(409);
      await place(token, courier('2020-01-06T10:00:00.000Z')).expect(409);
      // The cart is still there: nothing was booked.
      expect((await slotAt(first!)).booked).toBe(0);
    });

    it('books a slot: the view has its window and booked grows', async () => {
      const [start] = await farSlots(2);
      const token = await cart(SHOP);
      const { body } = await place(token, courier(start)).expect(201);
      const slot = await slotAt(start!);
      expect(body.order.shipment).toMatchObject({
        method: 'courier',
        slotStart: start,
        slotEnd: slot.endsAt,
      });
      expect(slot).toMatchObject({ booked: 1, capacity: 2, available: true });

      const staffView = await http()
        .get(`/orders/${body.order.number}`)
        .set('Authorization', auth('owner'))
        .expect(200);
      expect(staffView.body.shipment.slotStart).toBe(start);

      const [row] = await db
        .select()
        .from(shipments)
        .where(eq(shipments.orderId, (await orderId(body.order.number))!));
      expect(row!.deliverySlotId).not.toBeNull();
      expect(row!.slotStart!.toISOString()).toBe(start);
    });

    it('fills a slot: the next order gets 409, the public list marks it unavailable', async () => {
      const [, start] = await farSlots(2);
      for (let i = 0; i < 2; i++) {
        await place(await cart(SHOP), courier(start)).expect(201);
      }
      await place(await cart(SHOP), courier(start)).expect(409);
      expect(await slotAt(start!)).toMatchObject({
        booked: 2,
        available: false,
      });
      const { body } = await http()
        .get('/cart/delivery-slots')
        .set('X-Cart-Token', await cart(SHOP))
        .expect(200);
      expect(
        body.slots.find((s: { startsAt: string }) => s.startsAt === start)
          .available,
      ).toBe(false);
    });

    it('gives the last place to one of two concurrent orders', async () => {
      const [start] = await farSlots(1);
      const tokens = [await cart(SHOP), await cart(SHOP)];
      const results = await Promise.all(
        tokens.map((t) => place(t, courier(start))),
      );
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        201, 409,
      ]);
      expect((await slotAt(start!)).booked).toBe(1);
    });

    it('frees the place when the order is cancelled', async () => {
      const [, start] = await farSlots(1);
      const { body } = await place(await cart(SHOP), courier(start)).expect(
        201,
      );
      expect((await slotAt(start!)).booked).toBe(1);
      await place(await cart(SHOP), courier(start)).expect(409);

      await http()
        .post(`/orders/${body.order.number}/cancel`)
        .set('Authorization', auth('owner'))
        .expect(200);
      expect(await slotAt(start!)).toMatchObject({
        booked: 0,
        available: true,
      });
      await place(await cart(SHOP), courier(start)).expect(201);
      expect((await slotAt(start!)).booked).toBe(1);
    });

    it('lets a store without a schedule deliver without a slot, and refuses a slot', async () => {
      const { body } = await place(await cart(PLAIN), courier()).expect(201);
      expect(body.order.shipment).toMatchObject({
        slotStart: null,
        slotEnd: null,
      });
      const [start] = await farSlots(2);
      await place(await cart(PLAIN), courier(start)).expect(409);
    });

    it('takes no slot for a pickup', async () => {
      const { body } = await place(await cart(SHOP), {
        method: 'pickup',
      }).expect(201);
      expect(body.order.shipment.slotStart).toBeNull();
    });
  });

  describe('capacity override', () => {
    const put = (who: string, startsAt: string, capacity: number | null) =>
      http()
        .put(`${slotsUrl(SHOP)}/${encodeURIComponent(startsAt)}`)
        .set('Authorization', auth(who))
        .send({ capacity });

    it('closes a slot with 0, restores it with null, keeps bookings', async () => {
      const [, , start] = await farSlots(2);
      await place(await cart(SHOP), courier(start)).expect(201);

      const closed = await put('admin', start!, 0).expect(200);
      expect(closed.body).toMatchObject({
        capacity: 0,
        booked: 1,
        overridden: true,
        available: false,
      });
      expect(await slotAt(start!)).toMatchObject({
        capacity: 0,
        booked: 1,
        available: false,
      });
      await place(await cart(SHOP), courier(start)).expect(409);

      const restored = await put('admin', start!, null).expect(200);
      expect(restored.body).toMatchObject({
        capacity: 2,
        booked: 1,
        overridden: false,
        available: true,
      });
      await place(await cart(SHOP), courier(start)).expect(201);
    });

    it('lets an override on an unbooked slot open or limit it', async () => {
      const [start] = await farSlots(1);
      const other = (await farSlots(1))[3]!;
      await put('owner', start!, 5).expect(200);
      expect(await slotAt(start!)).toMatchObject({
        capacity: 5,
        overridden: true,
      });
      await put('owner', other, 1000).expect(200);
      await put('owner', other, 1001).expect(400);
      await put('owner', other, -1).expect(400);
      await put('owner', other, null).expect(200);
    });

    it('answers 404 for a start that is no window and 409 for a past slot', async () => {
      const [start] = await farSlots(2);
      const odd = new Date(Date.parse(start!) + 30 * 60_000).toISOString();
      await put('admin', odd, 1).expect(404);
      await put('admin', '2020-01-06T10:00:00.000Z', 1).expect(409);
      await put('florist', start!, 1).expect(403);
    });
  });

  /** Reads the order id of a placed order by its number. */
  async function orderId(number: string): Promise<string | undefined> {
    const [row] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.number, number));
    return row?.id;
  }
});
