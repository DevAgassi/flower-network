// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, asc, eq, inArray, like } from 'drizzle-orm';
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
/** A point `km` kilometers due north of the store (1° latitude ≈ 111.195 km). */
const north = (km: number) => ({
  latitude: STORE_POINT.latitude + km / 111.19508,
  longitude: STORE_POINT.longitude,
});

const contact = { name: 'Olena Test', phone: '+380 44 000 00 00' };
const courierTo = (km: number) => ({
  method: 'courier',
  address: `Test avenue ${km} km`,
  ...north(km),
});

/** 3 km for 100.00; 7 km for 200.00 from a goods total of 500.00. */
const ZONES = [
  { radiusM: 7000, cost: '20000', minOrderTotal: '50000' },
  { radiusM: 3000, cost: '10000' },
];

describe('Delivery zones and shipping rates (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let NO_ZONES: string;
  let WAREHOUSE: string;
  let rose: string;
  let counter = 0;
  const cartTokens: string[] = [];
  const userIds: string[] = [];
  const sessions: Record<string, string> = {};

  const unique = () => `${TAG}-${++counter}`;
  const http = () => request(app.getHttpServer());
  const auth = (who: string) => `Bearer ${sessions[who]}`;
  const zonesUrl = (id: string) => `/locations/${id}/delivery-zones`;
  const putZones = (who: string, id: string, zones: object[]) =>
    http().put(zonesUrl(id)).set('Authorization', auth(who)).send({ zones });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-delivery-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    sessions[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  /** A cart at `locationId` with `qty` roses (120.00 each); returns its token. */
  const cart = async (locationId: string | null, qty = 1): Promise<string> => {
    const { body } = await http()
      .post('/cart')
      .send(locationId ? { locationId } : {})
      .expect(201);
    const token = body.token as string;
    cartTokens.push(token);
    if (qty) {
      await http()
        .put(`/cart/items/${rose}`)
        .set('X-Cart-Token', token)
        .send({ qty })
        .expect(200);
    }
    return token;
  };

  const rates = (
    token: string,
    point?: { latitude: number; longitude: number },
  ) =>
    http()
      .get('/cart/shipping-rates')
      .query(point ?? {})
      .set('X-Cart-Token', token);

  const place = (token: string, shipment: object) =>
    http()
      .post('/orders')
      .set('X-Cart-Token', token)
      .send(withPayment({ contact, shipment }));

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
    NO_ZONES = (await store('no zones')).id;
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
      [SHOP, NO_ZONES].map((locationId) => ({
        variantId: rose,
        locationId,
        physicalQty: 100,
      })),
    );
  });

  afterAll(async () => {
    if (!app) return;
    const locationIds = [SHOP, NO_ZONES, WAREHOUSE].filter(Boolean);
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

  describe('zones', () => {
    it('replaces the set, sorted by radius; an empty set clears it', async () => {
      const empty = await http()
        .get(zonesUrl(SHOP))
        .set('Authorization', auth('florist'))
        .expect(200);
      expect(empty.body).toEqual({ locationId: SHOP, zones: [] });

      const { body } = await putZones('admin', SHOP, ZONES).expect(200);
      expect(body.zones).toEqual([
        {
          id: expect.any(String),
          radiusM: 3000,
          cost: '10000',
          minOrderTotal: '0',
        },
        {
          id: expect.any(String),
          radiusM: 7000,
          cost: '20000',
          minOrderTotal: '50000',
        },
      ]);

      await putZones('owner', SHOP, []).expect(200);
      const cleared = await http()
        .get(zonesUrl(SHOP))
        .set('Authorization', auth('owner'))
        .expect(200);
      expect(cleared.body.zones).toEqual([]);

      await putZones('owner', SHOP, ZONES).expect(200);
    });

    it('shows visitors the prices of the stores that deliver', async () => {
      await putZones('owner', SHOP, ZONES).expect(200);
      const { body } = await http()
        .get('/storefront/delivery-zones')
        .expect(200);
      const stores = body.items as { id: string }[];
      expect(stores.find(({ id }) => id === SHOP)).toEqual({
        id: SHOP,
        name: `${TAG} shop`,
        zones: [
          { radiusM: 3000, cost: '10000', minOrderTotal: '0' },
          { radiusM: 7000, cost: '20000', minOrderTotal: '50000' },
        ],
      });
      expect(stores.some(({ id }) => id === NO_ZONES)).toBe(false);
    });

    it('validates the set', async () => {
      const zone = { radiusM: 1000, cost: '100' };
      for (const zones of [
        [zone, { ...zone, cost: '200' }],
        [{ ...zone, radiusM: 0 }],
        [{ ...zone, radiusM: 100001 }],
        [{ ...zone, radiusM: 1.5 }],
        [{ ...zone, cost: '-1' }],
        [{ ...zone, cost: 100 }],
        [{ ...zone, minOrderTotal: 'x' }],
        Array.from({ length: 21 }, (_, i) => ({ ...zone, radiusM: i + 1 })),
      ]) {
        await putZones('owner', SHOP, zones).expect(400);
      }
      await http()
        .put(zonesUrl(SHOP))
        .set('Authorization', auth('owner'))
        .send({})
        .expect(400);
      // Nothing changed.
      const { body } = await http()
        .get(zonesUrl(SHOP))
        .set('Authorization', auth('owner'))
        .expect(200);
      expect(body.zones.map((z: { radiusM: number }) => z.radiusM)).toEqual([
        3000, 7000,
      ]);
    });

    it('refuses a warehouse and an unknown location', async () => {
      await putZones('owner', WAREHOUSE, ZONES).expect(409);
      await putZones('owner', randomUUID(), ZONES).expect(404);
      await http()
        .get(zonesUrl(randomUUID()))
        .set('Authorization', auth('owner'))
        .expect(404);
    });

    it('lets every staff member read and only managers replace', async () => {
      await putZones('florist', SHOP, ZONES).expect(403);
      await http().get(zonesUrl(SHOP)).expect(401);
      await http().put(zonesUrl(SHOP)).send({ zones: ZONES }).expect(401);
    });
  });

  describe('cart preview', () => {
    it('prices each zone and explains a refusal', async () => {
      const one = await cart(SHOP, 1);
      const pickup = {
        method: 'pickup',
        available: true,
        cost: '0',
        reason: null,
        distanceM: null,
        minOrderTotal: null,
      };

      const near = await rates(one, north(2)).expect(200);
      expect(near.body.options[0]).toEqual(pickup);
      expect(near.body.options[1]).toMatchObject({
        method: 'courier',
        available: true,
        cost: '10000',
        reason: null,
        minOrderTotal: '0',
      });
      expect(near.body.options[1].distanceM).toBeGreaterThan(1900);
      expect(near.body.options[1].distanceM).toBeLessThan(2100);

      const middle = await rates(one, north(5)).expect(200);
      expect(middle.body.options[1]).toMatchObject({
        available: false,
        cost: null,
        reason: 'below_minimum',
        minOrderTotal: '50000',
      });

      const five = await cart(SHOP, 5);
      const enough = await rates(five, north(5)).expect(200);
      expect(enough.body.options[1]).toMatchObject({
        available: true,
        cost: '20000',
      });

      const far = await rates(one, north(10)).expect(200);
      expect(far.body.options[1]).toMatchObject({
        available: false,
        reason: 'out_of_zone',
        minOrderTotal: null,
      });

      const noPoint = await rates(one).expect(200);
      expect(noPoint.body.options[1]).toMatchObject({
        available: false,
        reason: 'address_required',
        distanceM: null,
      });
    });

    it('says when the store does not deliver', async () => {
      const token = await cart(NO_ZONES, 1);
      const { body } = await rates(token, north(1)).expect(200);
      expect(body.options[1]).toMatchObject({
        method: 'courier',
        available: false,
        reason: 'no_delivery',
      });
    });

    it('needs a store, both coordinates and valid numbers', async () => {
      await rates(await cart(null, 0), north(1)).expect(409);
      const token = await cart(SHOP, 1);
      for (const query of [
        { latitude: 50.46 },
        { longitude: 30.52 },
        { latitude: 91, longitude: 30.52 },
        { latitude: 'abc', longitude: 30.52 },
        { latitude: '', longitude: 30.52 },
      ]) {
        await http()
          .get('/cart/shipping-rates')
          .query(query)
          .set('X-Cart-Token', token)
          .expect(400);
      }
      await http().get('/cart/shipping-rates').expect(400);
    });
  });

  describe('placing', () => {
    it('charges the zone, freezes its rate and links the adjustment', async () => {
      const token = await cart(SHOP, 1);
      const { body } = await place(token, courierTo(2)).expect(201);
      expect(body.order).toMatchObject({
        itemTotal: '12000',
        shipmentTotal: '10000',
        adjustmentTotal: '0',
        total: '22000',
        shipment: { method: 'courier', state: 'pending', cost: '10000' },
        adjustments: [
          {
            orderItemId: null,
            shipmentId: expect.any(String),
            sourceType: 'shipping',
            label: 'Delivery',
            amount: '10000',
          },
        ],
      });

      const [order] = await db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.cartTokenHash, hashCartToken(token)));
      const [shipment] = await db
        .select()
        .from(shipments)
        .where(eq(shipments.orderId, order!.id));
      expect(shipment).toMatchObject({
        deliveryLatitude: north(2).latitude,
        deliveryLongitude: north(2).longitude,
      });
      const stored = await db
        .select()
        .from(shippingRates)
        .where(eq(shippingRates.shipmentId, shipment!.id))
        .orderBy(asc(shippingRates.method));
      expect(stored).toMatchObject([
        {
          method: 'pickup',
          cost: 0n,
          isSelected: false,
          zoneRadiusM: null,
          distanceM: null,
        },
        {
          method: 'courier',
          cost: 10000n,
          isSelected: true,
          zoneRadiusM: 3000,
        },
      ]);
      const [adjustment] = await db
        .select()
        .from(orderAdjustments)
        .where(eq(orderAdjustments.orderId, order!.id));
      expect(adjustment).toMatchObject({
        shipmentId: shipment!.id,
        sourceId: stored[1]!.id,
      });
      expect(body.order.adjustments[0].shipmentId).toBe(shipment!.id);

      // Later price changes do not touch the placed order.
      await putZones('owner', SHOP, [{ radiusM: 3000, cost: '99999' }]).expect(
        200,
      );
      const staffView = await http()
        .get(`/orders/${body.order.number}`)
        .set('Authorization', auth('owner'))
        .expect(200);
      expect(staffView.body).toMatchObject({
        shipmentTotal: '10000',
        total: '22000',
        shipment: {
          cost: '10000',
          latitude: north(2).latitude,
          longitude: north(2).longitude,
        },
      });
      expect(staffView.body.shipment.distanceM).toBe(stored[1]!.distanceM);
      const guest = await http()
        .get('/orders/guest')
        .set('X-Order-Token', body.token)
        .expect(200);
      expect(guest.body.shipment).toEqual({
        method: 'courier',
        state: 'pending',
        cost: '10000',
        slotStart: null,
        slotEnd: null,
      });
      await putZones('owner', SHOP, ZONES).expect(200);
    });

    it('stores only the pickup rate for a pickup without a point', async () => {
      const token = await cart(SHOP, 1);
      const { body } = await place(token, { method: 'pickup' }).expect(201);
      expect(body.order).toMatchObject({
        shipmentTotal: '0',
        total: '12000',
        adjustments: [],
        shipment: { method: 'pickup', cost: '0' },
      });
      const stored = await db
        .select({
          method: shippingRates.method,
          isSelected: shippingRates.isSelected,
        })
        .from(shippingRates)
        .innerJoin(shipments, eq(shipments.id, shippingRates.shipmentId))
        .innerJoin(orders, eq(orders.id, shipments.orderId))
        .where(eq(orders.number, body.order.number));
      expect(stored).toEqual([{ method: 'pickup', isSelected: true }]);
    });

    it('refuses an unavailable courier with the reason and writes nothing', async () => {
      const cases: [string, number, object, RegExp][] = [
        [SHOP, 1, courierTo(10), /outside the store's delivery zones/],
        [SHOP, 1, courierTo(5), /goods total of at least 50000/],
        [NO_ZONES, 1, courierTo(1), /This store does not deliver/],
      ];
      for (const [locationId, qty, shipment, message] of cases) {
        const token = await cart(locationId, qty);
        const refused = await place(token, shipment).expect(409);
        expect(refused.body.message).toMatch(message);
        // The cart is still there and no order came out of it.
        await http().get('/cart').set('X-Cart-Token', token).expect(200);
        const placed = await db
          .select({ id: orders.id })
          .from(orders)
          .where(
            and(
              eq(orders.cartTokenHash, hashCartToken(token)),
              eq(orders.locationId, locationId),
            ),
          );
        expect(placed).toEqual([]);
      }
    });

    it('delivers to the outer zone once the goods reach its minimum', async () => {
      const token = await cart(SHOP, 5);
      const { body } = await place(token, courierTo(5)).expect(201);
      expect(body.order).toMatchObject({
        itemTotal: '60000',
        shipmentTotal: '20000',
        total: '80000',
      });
    });
  });
});
