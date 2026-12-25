// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomInt, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like, sql } from 'drizzle-orm';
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
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { StockLedger } from '../src/inventory/stock-ledger.service.js';
import { purgeStock, receiveStock } from './stock-helpers.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';
import { orderSearchCondition } from '../src/orders/order-search.js';
import {
  orderAdjustments,
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import {
  deliveryZones,
  shipments,
  shippingRates,
} from '../src/fulfillment/fulfillment.schema.js';
import { INVARIANTS } from '../src/seed/invariants.js';
import {
  type StateChangeRow,
  stateChanges,
} from '../src/state-changes/state-changes.schema.js';
import { payOrder, withPayment } from './payment-helpers.js';

/** Every slug, SKU and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

const contact = { name: 'Olena Test', phone: '+380 44 000 00 00' };
const pickup = { method: 'pickup' };
/** About 1.1 km north of the test shops, inside their free 5 km zone. */
const courier = {
  method: 'courier',
  address: 'Khreshchatyk 1, apt 5, Kyiv',
  latitude: 50.46,
  longitude: 30.52,
};

describe('Orders (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let OTHER_SHOP: string;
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
    patch: (url: string, body: object) =>
      http()
        .patch(url)
        .set('Authorization', `Bearer ${sessions[who]}`)
        .send(body),
  });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-orders-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    sessions[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  /** An active product's master variant with a price, and its product id. */
  const newVariant = async (price = '12000') => {
    const id = unique();
    const { body } = await as('owner')
      .post('/products', {
        name: `Flower ${id}`,
        slug: id,
        sku: id,
        price,
      })
      .expect(201);
    await as('owner')
      .patch(`/products/${body.id}`, { status: 'active' })
      .expect(200);
    return {
      id: body.variants[0].id as string,
      productId: body.id as string,
      sku: id,
    };
  };

  const stock = (variantId: string, locationId: string, physicalQty = 20) =>
    receiveStock(db, app.get(StockLedger), locationId, variantId, physicalQty);

  /** A cart at `locationId` holding `lines`; returns its token. */
  const filledCart = async (
    locationId: string | null,
    lines: { variantId: string; qty: number }[],
  ): Promise<string> => {
    const { body } = await http()
      .post('/cart')
      .send(locationId ? { locationId } : {})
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
    body: object = { contact, shipment: pickup },
  ) =>
    http()
      .post('/orders')
      .set('X-Cart-Token', cartToken)
      .send(withPayment(body as { shipment?: unknown }));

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

    await staff('owner', 'owner', []);
    await staff('admin', 'admin', []);
    await staff('florist', 'florist', [SHOP]);
    await staff('courier', 'courier', [SHOP]);
    // Free delivery within 5 km, so the totals here are the goods only; the
    // priced zones are covered by delivery.e2e-spec.ts.
    for (const id of [SHOP, OTHER_SHOP]) {
      await http()
        .put(`/locations/${id}/delivery-zones`)
        .set('Authorization', `Bearer ${sessions.owner}`)
        .send({ zones: [{ radiusM: 5000, cost: '0' }] })
        .expect(200);
    }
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
    if (locationIds.length) {
      await purgeStock(db, locationIds);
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

  it('places a ready cart: snapshot, totals of the cart, cart deleted', async () => {
    const rose = await newVariant('12000');
    const tulip = await newVariant('4550');
    await stock(rose.id, SHOP);
    await stock(tulip.id, SHOP);
    const cartToken = await filledCart(SHOP, [
      { variantId: rose.id, qty: 3 },
      { variantId: tulip.id, qty: 2 },
    ]);
    const cartView = await http()
      .get('/cart')
      .set('X-Cart-Token', cartToken)
      .expect(200);

    const { body } = await place(cartToken, {
      contact: { ...contact, email: 'buyer@example.com' },
      shipment: pickup,
    }).expect(201);

    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.order).toMatchObject({
      // Paid in the store: confirmed at placement (PAY-01).
      state: 'confirmed',
      paymentMethod: 'in_store',
      paymentExpiresAt: null,
      paymentState: 'pending',
      locationId: SHOP,
      itemTotal: '45100',
      adjustmentTotal: '0',
      promoTotal: '0',
      shipmentTotal: '0',
      total: cartView.body.total,
      paymentTotal: '0',
      adjustments: [],
      shipmentState: 'pending',
      shipment: { method: 'pickup', state: 'pending', cost: '0' },
    });
    expect(body.order.total).toBe('45100');
    expect(body.order.number).toMatch(/^R[0-9]{9}$/);
    expect(body.order).not.toHaveProperty('contact');
    expect(body.order.items).toEqual([
      expect.objectContaining({
        variantId: rose.id,
        productName: `Flower ${rose.sku}`,
        sku: rose.sku.toUpperCase(),
        qty: 3,
        unitPrice: '12000',
        amount: '36000',
        adjustmentTotal: '0',
        total: '36000',
      }),
      expect.objectContaining({
        variantId: tulip.id,
        qty: 2,
        unitPrice: '4550',
        amount: '9100',
      }),
    ]);

    await http().get('/cart').set('X-Cart-Token', cartToken).expect(404);
    const [row] = await db
      .select()
      .from(orders)
      .where(eq(orders.number, body.order.number));
    expect(row).toMatchObject({
      channel: 'online',
      contactName: contact.name,
      contactEmail: 'buyer@example.com',
      cartTokenHash: hashCartToken(cartToken),
      token: body.token,
    });
  });

  it('is idempotent per cart token, also for concurrent submits', async () => {
    const rose = await newVariant();
    await stock(rose.id, SHOP);
    const cartToken = await filledCart(SHOP, [{ variantId: rose.id, qty: 1 }]);

    const [a, b] = await Promise.all([place(cartToken), place(cartToken)]);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.order.number).toBe(a.body.order.number);
    expect(b.body.token).toBe(a.body.token);

    // A retry asking for another shipment gets the order as it was placed.
    const again = await place(cartToken, {
      contact,
      shipment: courier,
    }).expect(201);
    expect(again.body.order.number).toBe(a.body.order.number);
    expect(again.body.order.shipment).toEqual({
      method: 'pickup',
      state: 'pending',
      cost: '0',
      slotStart: null,
      slotEnd: null,
    });
    const rows = await db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.cartTokenHash, hashCartToken(cartToken)));
    expect(rows).toHaveLength(1);
    const shipmentRows = await db
      .select({ method: shipments.method })
      .from(shipments)
      .where(eq(shipments.orderId, rows[0]!.id));
    expect(shipmentRows).toEqual([{ method: 'pickup' }]);
  });

  it('refuses a cart that is not ready and writes nothing', async () => {
    const rose = await newVariant();
    await stock(rose.id, SHOP, 1);

    const noStore = await filledCart(null, [{ variantId: rose.id, qty: 1 }]);
    const noStoreRes = await place(noStore).expect(409);
    expect(noStoreRes.body.message).toContain('location_required');

    const empty = await filledCart(SHOP, []);
    expect((await place(empty).expect(409)).body.message).toContain('empty');

    const short = await filledCart(SHOP, [{ variantId: rose.id, qty: 2 }]);
    expect((await place(short).expect(409)).body.message).toContain(
      'insufficient_stock',
    );

    // The carts survive and no order came from them.
    await http().get('/cart').set('X-Cart-Token', short).expect(200);
    const rows = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        inArray(
          orders.cartTokenHash,
          [noStore, empty, short].map(hashCartToken),
        ),
      );
    expect(rows).toHaveLength(0);
  });

  it('answers 404 for an unknown cart and 400 for bad input', async () => {
    await place('A'.repeat(43)).expect(404);
    await http()
      .post('/orders')
      .send({ contact, shipment: pickup })
      .expect(400);
    const rose = await newVariant();
    await stock(rose.id, SHOP);
    const cartToken = await filledCart(SHOP, [{ variantId: rose.id, qty: 1 }]);
    await place(cartToken, {
      contact: { name: '', phone: '+380' },
      shipment: pickup,
    }).expect(400);
    await place(cartToken, {}).expect(400);
    // The shipment: required, a known method, an address and a point for
    // the courier.
    for (const shipment of [
      undefined,
      { method: 'drone' },
      { method: 'courier' },
      { ...courier, address: '   ' },
      { ...courier, address: 'x'.repeat(501) },
      { method: 'courier', address: courier.address },
      { ...courier, latitude: undefined },
      { ...courier, latitude: 91 },
      { ...courier, longitude: '30.52' },
    ]) {
      await place(cartToken, { contact, shipment }).expect(400);
    }
    // Bad input wrote nothing: the cart is still there.
    await http().get('/cart').set('X-Cart-Token', cartToken).expect(200);
  });

  it('keeps the snapshot when the catalog changes', async () => {
    const rose = await newVariant('12000');
    await stock(rose.id, SHOP);
    const cartToken = await filledCart(SHOP, [{ variantId: rose.id, qty: 1 }]);
    const { body } = await place(cartToken).expect(201);

    await as('owner')
      .patch(`/products/${rose.productId}`, { name: 'Renamed' })
      .expect(200);
    await as('owner')
      .patch(`/products/${rose.productId}/variants/${rose.id}`, {
        price: '99900',
      })
      .expect(200);

    const guest = await http()
      .get('/orders/guest')
      .set('X-Order-Token', body.token)
      .expect(200);
    expect(guest.body.items[0]).toMatchObject({
      productName: `Flower ${rose.sku}`,
      unitPrice: '12000',
    });
    expect(guest.body.total).toBe('12000');
  });

  it('shows the guest view by token only, without contact data', async () => {
    const rose = await newVariant();
    await stock(rose.id, SHOP);
    const cartToken = await filledCart(SHOP, [{ variantId: rose.id, qty: 1 }]);
    const { body } = await place(cartToken).expect(201);

    const guest = await http()
      .get('/orders/guest')
      .set('X-Order-Token', body.token)
      .expect(200);
    const { history, ...order } = guest.body;
    expect(order).toEqual(body.order);
    expect(JSON.stringify(guest.body)).not.toContain(contact.phone);
    const step = (state: string) => ({
      state,
      at: expect.stringMatching(/Z$/) as string,
    });
    // Paid in the store: the system confirms it at once.
    expect(history).toEqual([step('placed'), step('confirmed')]);

    // A step of the staff comes without the person who made it.
    await as('florist')
      .post(`/orders/${body.order.number}/transitions`, {
        event: 'start_assembly',
      })
      .expect(200);
    const later = await http()
      .get('/orders/guest')
      .set('X-Order-Token', body.token)
      .expect(200);
    expect(later.body.history).toEqual([...history, step('assembling')]);

    await http().get('/orders/guest').expect(400);
    await http()
      .get('/orders/guest')
      .set('X-Order-Token', 'B'.repeat(43))
      .expect(404);
  });

  it('lets staff read orders of their locations only', async () => {
    const rose = await newVariant();
    await stock(rose.id, SHOP);
    await stock(rose.id, OTHER_SHOP);
    const here = (
      await place(
        await filledCart(SHOP, [{ variantId: rose.id, qty: 1 }]),
      ).expect(201)
    ).body.order;
    const there = (
      await place(
        await filledCart(OTHER_SHOP, [{ variantId: rose.id, qty: 1 }]),
      ).expect(201)
    ).body.order;

    await http().get('/orders').expect(401);
    await as('courier').get('/orders').expect(403);

    const detail = await as('owner').get(`/orders/${there.number}`).expect(200);
    expect(detail.body).toMatchObject({
      number: there.number,
      channel: 'online',
      contact: { name: contact.name, phone: contact.phone, email: null },
      shipment: { method: 'pickup', state: 'pending', address: null },
    });
    expect(detail.body.items[0]).toMatchObject({ unitCost: null, cost: null });

    await as('florist').get(`/orders/${here.number}`).expect(200);
    await as('florist').get(`/orders/${there.number}`).expect(403);
    await as('florist').get(`/orders?locationId=${OTHER_SHOP}`).expect(403);
    await as('owner').get('/orders/R000000000').expect(404);
    await as('owner').get('/orders/not-a-number').expect(400);

    const mine = await as('florist')
      .get(`/orders?limit=200&state=confirmed`)
      .expect(200);
    const numbers = mine.body.items.map((o: { number: string }) => o.number);
    expect(numbers).toContain(here.number);
    expect(numbers).not.toContain(there.number);

    const page = await as('owner')
      .get(`/orders?locationId=${OTHER_SHOP}&limit=1`)
      .expect(200);
    expect(page.body.items).toEqual([
      expect.objectContaining({
        number: there.number,
        locationId: OTHER_SHOP,
        contactName: contact.name,
        shipmentState: 'pending',
        total: there.total,
      }),
    ]);
  });

  it('searches orders by number, name, email and phone digits, within the location scope (ADM-08)', async () => {
    const rose = await newVariant();
    await stock(rose.id, SHOP);
    await stock(rose.id, OTHER_SHOP);
    // A name, an email and a phone only this run has; `_` must stay literal.
    const digits = String(randomInt(1_000_000, 10_000_000));
    const buyer = {
      name: `Ірина ${TAG}_x`,
      phone: `+380 (67) ${digits.slice(0, 3)}-${digits.slice(3)}`,
      email: `Iryna.${TAG}@example.com`,
    };
    const placeAt = async (locationId: string) =>
      (
        await place(
          await filledCart(locationId, [{ variantId: rose.id, qty: 1 }]),
          { contact: buyer, shipment: pickup },
        ).expect(201)
      ).body.order.number as string;
    const here = await placeAt(SHOP);
    const there = await placeAt(OTHER_SHOP);

    const find = async (who: string, query: Record<string, string>) => {
      const { body } = await as(who)
        .get(`/orders?${new URLSearchParams({ limit: '200', ...query })}`)
        .expect(200);
      return body.items.map((o: { number: string }) => o.number) as string[];
    };

    // Newest first, whatever the field.
    for (const q of [
      `ірина ${TAG}`,
      `iryna.${TAG}@EXAMPLE`,
      `067${digits}`,
      `67 ${digits.slice(0, 3)} ${digits.slice(3)}`,
    ]) {
      expect(await find('owner', { q }), q).toEqual([there, here]);
    }
    // The digits of a text with letters are no phone.
    expect(await find('owner', { q: `x${digits}` })).toEqual([]);
    // The number: whole in any case, or its last digits.
    expect(await find('owner', { q: here.toLowerCase() })).toEqual([here]);
    expect(await find('owner', { q: here.slice(3) })).toContain(here);
    // `_` and `%` are not wildcards.
    expect(await find('owner', { q: `${TAG}_x` })).toEqual([there, here]);
    expect(await find('owner', { q: `${TAG}__` })).toEqual([]);
    expect(await find('owner', { q: `${TAG}%x` })).toEqual([]);

    // The scope and the other filters still apply.
    expect(await find('florist', { q: buyer.name })).toEqual([here]);
    expect(await find('owner', { q: buyer.name, locationId: SHOP })).toEqual([
      here,
    ]);
    expect(await find('owner', { q: buyer.name, state: 'cancelled' })).toEqual(
      [],
    );
    expect(await find('owner', { q: buyer.name, channel: 'online' })).toEqual([
      there,
      here,
    ]);
    expect(await find('owner', { q: buyer.name, channel: 'pos' })).toEqual([]);

    // Paging keeps the search.
    const first = await as('owner')
      .get(`/orders?q=${TAG}_x&limit=1`)
      .expect(200);
    expect(first.body.items[0].number).toBe(there);
    const second = await as('owner')
      .get(`/orders?q=${TAG}_x&limit=1&cursor=${first.body.nextCursor}`)
      .expect(200);
    expect(second.body.items[0].number).toBe(here);
    expect(second.body.nextCursor).toBeNull();

    await as('owner').get('/orders?q=%20').expect(400);
    await as('owner')
      .get(`/orders?q=${'a'.repeat(101)}`)
      .expect(400);
    await as('owner').get('/orders?channel=phone').expect(400);

    // A guest order belongs to no account.
    const detail = await as('owner').get(`/orders/${here}`).expect(200);
    expect(detail.body.customerId).toBeNull();
  });

  it('serves every field of the staff search from an index (ORD-07)', async () => {
    const plan = await db.transaction(async (tx) => {
      // The test table is too small for the planner to prefer an index by
      // itself: leave it only the bitmap scan. A field whose expression does
      // not match its index would still be a sequential scan here.
      await tx.execute(sql`set local enable_seqscan = off`);
      await tx.execute(sql`set local enable_indexscan = off`);
      const { rows } = await tx.execute<{ 'QUERY PLAN': string }>(
        sql`explain ${tx.select().from(orders).where(orderSearchCondition('050 123 45'))}`,
      );
      return rows.map((row) => row['QUERY PLAN']).join('\n');
    });
    for (const field of [
      'number',
      'contact_name',
      'contact_email',
      'contact_phone',
    ]) {
      expect(plan).toContain(`on orders_${field}_trgm_idx`);
    }
    expect(plan).not.toContain('Seq Scan');
  });

  describe('recipient and card (FUL-04)', () => {
    const recipient = { name: 'Olena Koval', phone: '+380 67 111 22 33' };
    const cardMessage = 'Happy birthday!\nWith love';
    const GUEST_HIDDEN = ['recipient', 'cardMessage', 'isAnonymous'];

    const placeWith = async (shipment: object) => {
      const rose = await newVariant();
      await stock(rose.id, SHOP);
      const cartToken = await filledCart(SHOP, [
        { variantId: rose.id, qty: 1 },
      ]);
      return { cartToken, res: await place(cartToken, { contact, shipment }) };
    };

    it('shows recipient, card and anonymity to staff, never to the guest', async () => {
      const { res } = await placeWith({
        ...courier,
        recipient,
        cardMessage,
        isAnonymous: true,
      });
      expect(res.status).toBe(201);
      for (const key of GUEST_HIDDEN) {
        expect(res.body.order.shipment).not.toHaveProperty(key);
      }
      const staffView = await as('owner')
        .get(`/orders/${res.body.order.number}`)
        .expect(200);
      expect(staffView.body.shipment).toMatchObject({
        recipient,
        cardMessage,
        isAnonymous: true,
      });
      const guest = await http()
        .get('/orders/guest')
        .set('X-Order-Token', res.body.token)
        .expect(200);
      for (const key of GUEST_HIDDEN) {
        expect(guest.body.shipment).not.toHaveProperty(key);
      }
      expect(JSON.stringify(guest.body)).not.toContain(recipient.name);
    });

    it('accepts a card on a pickup without a recipient', async () => {
      const { res } = await placeWith({ ...pickup, cardMessage });
      expect(res.status).toBe(201);
      const { body } = await as('owner')
        .get(`/orders/${res.body.order.number}`)
        .expect(200);
      expect(body.shipment).toMatchObject({
        recipient: null,
        cardMessage,
        isAnonymous: false,
      });
    });

    it('defaults to no recipient, no card, not anonymous', async () => {
      const { res } = await placeWith(pickup);
      expect(res.status).toBe(201);
      const { body } = await as('owner')
        .get(`/orders/${res.body.order.number}`)
        .expect(200);
      expect(body.shipment).toMatchObject({
        recipient: null,
        cardMessage: null,
        isAnonymous: false,
      });
    });

    it('refuses bad input with 400 and keeps the cart', async () => {
      const { cartToken, res } = await placeWith({
        ...pickup,
        isAnonymous: true,
      });
      expect(res.status).toBe(400);
      for (const shipment of [
        { ...courier, isAnonymous: true },
        { ...pickup, cardMessage: '   ' },
        { ...pickup, cardMessage: 'x'.repeat(501) },
        { ...pickup, recipient: { ...recipient, phone: 'call me' } },
        { ...pickup, recipient: { name: ' ', phone: recipient.phone } },
      ]) {
        await place(cartToken, { contact, shipment }).expect(400);
      }
      await http().get('/cart').set('X-Cart-Token', cartToken).expect(200);
      await place(cartToken, {
        contact,
        shipment: { ...pickup, recipient, isAnonymous: true },
      }).expect(201);
    });

    it('the database refuses a half-filled recipient or a lone anonymity', async () => {
      const { res } = await placeWith(pickup);
      const [order] = await db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.number, res.body.order.number));
      for (const bad of [
        { recipientName: 'Olena' },
        { recipientPhone: recipient.phone },
        { recipientName: ' ', recipientPhone: recipient.phone },
        { cardMessage: ' ' },
        { isAnonymous: true },
      ]) {
        await expect(
          db.update(shipments).set(bad).where(eq(shipments.orderId, order!.id)),
        ).rejects.toMatchObject({
          cause: expect.objectContaining({ constraint: 'shipments_recipient' }),
        });
      }
    });
  });

  describe('state machine', () => {
    /**
     * A freshly placed order at `locationId`: its number and guest token.
     * A pickup is paid in the store (confirmed at placement), a courier
     * order is paid online (the fake provider confirms it), unless
     * `unpaid`: an online order still `placed`, waiting for its payment.
     * `online`: a pickup paid online first (POS-05: only a paid order can be
     * completed; an in-store pickup is paid at the counter handover).
     */
    const placedOrder = async (
      locationId = SHOP,
      shipment: object = pickup,
      unpaid = false,
      online = false,
    ) => {
      const rose = await newVariant();
      await stock(rose.id, locationId);
      const { body } = await place(
        await filledCart(locationId, [{ variantId: rose.id, qty: 1 }]),
        {
          contact,
          shipment,
          ...(unpaid || online ? { paymentMethod: 'online' } : {}),
        },
      ).expect(201);
      if (body.order.paymentMethod === 'online' && !unpaid) {
        await payOrder(app.getHttpServer(), body.token).expect(201);
      }
      return { number: body.order.number as string, token: body.token };
    };
    const send = (who: string, number: string, event: string) =>
      as(who).post(`/orders/${number}/transitions`, { event });
    const stateOf = async (number: string) =>
      (await as('owner').get(`/orders/${number}`).expect(200)).body.state;

    it('walks the pickup path and shows each state to the guest', async () => {
      const { number, token } = await placedOrder(SHOP, pickup, false, true);
      // Paid online, so already confirmed.
      expect(await stateOf(number)).toBe('confirmed');
      for (const [event, state, shipmentState] of [
        ['start_assembly', 'assembling', 'pending'],
        ['mark_ready', 'ready_for_pickup', 'ready'],
        ['complete', 'completed', 'delivered'],
      ]) {
        if (event === 'mark_ready') {
          // A pickup never goes to the courier.
          const refused = await send('florist', number, 'dispatch').expect(409);
          expect(refused.body.message).toBe(
            'Cannot apply dispatch to a pickup order',
          );
        }
        const { body } = await send('florist', number, event!).expect(200);
        expect(body).toMatchObject({
          number,
          state,
          paymentState: 'paid',
          shipmentState,
          shipment: { method: 'pickup', state: shipmentState, address: null },
        });
        expect(body.contact.name).toBe(contact.name);
        const guest = await http()
          .get('/orders/guest')
          .set('X-Order-Token', token)
          .expect(200);
        expect(guest.body).toMatchObject({
          state,
          shipmentState,
          shipment: { method: 'pickup', state: shipmentState },
        });
      }
      // Terminal: nothing leaves `completed`.
      for (const event of ['confirm', 'complete']) {
        await send('florist', number, event).expect(409);
      }
      await as('owner').post(`/orders/${number}/cancel`).expect(409);
      expect(await stateOf(number)).toBe('completed');
    });

    it('walks the courier path and hides the address from the guest', async () => {
      const { number, token } = await placedOrder(SHOP, courier);
      // Paid online, so already confirmed.
      expect(await stateOf(number)).toBe('confirmed');
      await send('florist', number, 'start_assembly').expect(200);
      // A courier delivery is never waiting at the store.
      const refused = await send('florist', number, 'mark_ready').expect(409);
      expect(refused.body.message).toBe(
        'Cannot apply mark_ready to a courier order',
      );
      const shipped = await send('florist', number, 'dispatch').expect(200);
      expect(shipped.body).toMatchObject({
        state: 'in_delivery',
        shipmentState: 'shipped',
        shipment: {
          method: 'courier',
          state: 'shipped',
          address: courier.address,
          latitude: courier.latitude,
          longitude: courier.longitude,
          cost: '0',
        },
      });
      expect(shipped.body.shipment.distanceM).toBeGreaterThan(1000);
      const guest = await http()
        .get('/orders/guest')
        .set('X-Order-Token', token)
        .expect(200);
      expect(guest.body.shipment).toEqual({
        method: 'courier',
        state: 'shipped',
        cost: '0',
        slotStart: null,
        slotEnd: null,
      });
      expect(JSON.stringify(guest.body)).not.toContain(courier.address);

      await as('owner').post(`/orders/${number}/cancel`).expect(409);
      const { body } = await send('florist', number, 'complete').expect(200);
      expect(body).toMatchObject({
        state: 'completed',
        shipmentState: 'delivered',
        shipment: { state: 'delivered' },
      });
    });

    it('refuses an event not allowed from the current state', async () => {
      const { number } = await placedOrder(SHOP, pickup, true);
      const { body } = await send('florist', number, 'complete').expect(409);
      expect(body.message).toBe(
        'Cannot apply complete to an order that is placed',
      );
      await send('florist', number, 'start_assembly').expect(409);
      // An online order is confirmed only once paid.
      await send('florist', number, 'confirm').expect(409);
      expect(await stateOf(number)).toBe('placed');

      // Not a staff event, or not an event at all.
      for (const event of ['cancel', 'expire_pickup', 'pay', 'nope']) {
        await send('florist', number, event).expect(400);
      }
      await as('florist').post(`/orders/${number}/transitions`).expect(400);
      await send('owner', 'R000000000', 'confirm').expect(404);
    });

    it('cancels only with orders:cancel, until the courier has it', async () => {
      const { number, token } = await placedOrder();
      await as('florist').post(`/orders/${number}/cancel`).expect(403);
      await as('courier').post(`/orders/${number}/cancel`).expect(403);
      const { body } = await as('admin')
        .post(`/orders/${number}/cancel`)
        .expect(200);
      expect(body).toMatchObject({
        state: 'cancelled',
        shipmentState: 'cancelled',
        shipment: { state: 'cancelled' },
      });
      const guest = await http()
        .get('/orders/guest')
        .set('X-Order-Token', token)
        .expect(200);
      expect(guest.body.state).toBe('cancelled');
      await as('admin').post(`/orders/${number}/cancel`).expect(409);
      await send('florist', number, 'confirm').expect(409);

      const ready = (await placedOrder()).number;
      for (const event of ['start_assembly', 'mark_ready']) {
        await send('florist', ready, event).expect(200);
      }
      await as('owner').post(`/orders/${ready}/cancel`).expect(200);
    });

    it('limits transitions to the locations and permissions of the user', async () => {
      const { number } = await placedOrder(OTHER_SHOP);
      await http()
        .post(`/orders/${number}/transitions`)
        .send({ event: 'start_assembly' })
        .expect(401);
      await send('courier', number, 'start_assembly').expect(403);
      await send('florist', number, 'start_assembly').expect(403);
      expect(await stateOf(number)).toBe('confirmed');
      await send('admin', number, 'start_assembly').expect(200);
    });

    it('lets exactly one of two concurrent transitions through', async () => {
      const { number } = await placedOrder();
      const results = await Promise.all([
        send('florist', number, 'start_assembly'),
        send('owner', number, 'start_assembly'),
      ]);
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
      expect(await stateOf(number)).toBe('assembling');
    });
  });

  describe('state history (ORD-05)', () => {
    const placedOrder = async (
      locationId = SHOP,
      shipment: object = pickup,
    ) => {
      const rose = await newVariant();
      await stock(rose.id, locationId);
      const { body } = await place(
        await filledCart(locationId, [{ variantId: rose.id, qty: 1 }]),
        { contact, shipment },
      ).expect(201);
      return body.order.number as string;
    };
    const historyOf = async (who: string, number: string) =>
      (await as(who).get(`/orders/${number}/history`).expect(200)).body
        .items as {
        id: string;
        entityType: string;
        entityId: string;
        field: string;
        event: string | null;
        previousState: string | null;
        nextState: string;
        actor: { id: string; name: string } | null;
      }[];
    const rowsOf = async (number: string) => {
      const [order] = await db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.number, number));
      return db
        .select()
        .from(stateChanges)
        .where(eq(stateChanges.orderId, order!.id))
        .orderBy(stateChanges.id);
    };

    it('writes the creation rows at placement', async () => {
      const number = await placedOrder();
      const items = await historyOf('owner', number);
      const summary = items.map((i) => [
        i.entityType,
        i.field,
        i.previousState,
        i.nextState,
        i.event,
        i.actor,
      ]);
      expect(summary).toEqual(
        expect.arrayContaining([
          ['order', 'state', null, 'placed', null, null],
          ['order', 'payment_state', null, 'pending', null, null],
          ['shipment', 'state', null, 'pending', null, null],
        ]),
      );
      // A pickup paid in the store is confirmed at placement by the system.
      expect(summary).toContainEqual([
        'order',
        'state',
        'placed',
        'confirmed',
        'confirm',
        null,
      ]);
    });

    it('records the staff user and the event of a transition, oldest first', async () => {
      const number = await placedOrder();
      await as('florist')
        .post(`/orders/${number}/transitions`, { event: 'start_assembly' })
        .expect(200);
      await as('florist')
        .post(`/orders/${number}/transitions`, { event: 'mark_ready' })
        .expect(200);
      const items = await historyOf('florist', number);
      const ids = items.map((i) => i.id);
      expect(ids).toEqual([...ids].sort());
      const assembly = items.find((i) => i.nextState === 'assembling')!;
      expect(assembly).toMatchObject({
        entityType: 'order',
        previousState: 'confirmed',
        event: 'start_assembly',
        actor: { name: 'E2E florist' },
      });
      const orderReady = items.find(
        (i) => i.entityType === 'order' && i.event === 'mark_ready',
      );
      expect(orderReady).toMatchObject({
        previousState: 'assembling',
        nextState: 'ready_for_pickup',
        actor: { name: 'E2E florist' },
      });
      // The shipment moves with its own event, same actor.
      expect(
        items.find((i) => i.entityType === 'shipment' && i.event === 'ready'),
      ).toMatchObject({
        previousState: 'pending',
        nextState: 'ready',
        actor: { name: 'E2E florist' },
      });
    });

    it('writes nothing for a refused transition', async () => {
      const number = await placedOrder();
      const before = (await rowsOf(number)).length;
      await as('florist')
        .post(`/orders/${number}/transitions`, { event: 'complete' })
        .expect(409);
      await as('florist')
        .post(`/orders/${number}/transitions`, { event: 'dispatch' })
        .expect(409);
      expect(await rowsOf(number)).toHaveLength(before);
    });

    it('records a cancel with the actor and the shipment cancel', async () => {
      const number = await placedOrder();
      await as('admin').post(`/orders/${number}/cancel`).expect(200);
      const items = await historyOf('admin', number);
      const cancels = items.filter((i) => i.event === 'cancel');
      expect(cancels.map((i) => i.entityType).sort()).toEqual([
        'order',
        'shipment',
      ]);
      expect(cancels.every((i) => i.actor?.name === 'E2E admin')).toBe(true);
    });

    it('limits the history to orders:read and the locations of the user', async () => {
      const number = await placedOrder(OTHER_SHOP);
      await http().get(`/orders/${number}/history`).expect(401);
      await as('courier').get(`/orders/${number}/history`).expect(403);
      await as('florist').get(`/orders/${number}/history`).expect(403);
      await as('owner').get(`/orders/${number}/history`).expect(200);
      await as('owner').get('/orders/R000000000/history').expect(404);
      await as('owner').get('/orders/bad/history').expect(400);
    });

    /** Ids of every order, payment and shipment of the orders this file made. */
    const ourEntityIds = async () => {
      const orderIds = (
        await db
          .select({ id: orders.id })
          .from(orders)
          .where(inArray(orders.locationId, [SHOP, OTHER_SHOP]))
      ).map((o) => o.id);
      if (!orderIds.length) return new Set<string>();
      const paymentIds = await db
        .select({ id: payments.id })
        .from(payments)
        .where(inArray(payments.orderId, orderIds));
      const shipmentIds = await db
        .select({ id: shipments.id })
        .from(shipments)
        .where(inArray(shipments.orderId, orderIds));
      return new Set([
        ...orderIds,
        ...paymentIds.map((p) => p.id),
        ...shipmentIds.map((s) => s.id),
      ]);
    };

    /** Violating `entity_id`s of the ORD-05 invariants, read through `executor`. */
    const violatingEntities = async (executor: Pick<Database, 'execute'>) => {
      const found: Record<string, string[]> = {};
      for (const name of [
        'state_changes_match_current',
        'state_changes_chain_continuous',
      ]) {
        const invariant = INVARIANTS.find((i) => i.name === name)!;
        const result = await executor.execute<{ entity_id: string }>(
          sql`select v.entity_id from (${invariant.query}) v`,
        );
        found[name] = result.rows.map((r) => r.entity_id);
      }
      return found;
    };

    /** A paid courier order: order, payment and shipment all moved. */
    const paidCourierOrder = async () => {
      const rose = await newVariant();
      await stock(rose.id, SHOP);
      const { body } = await place(
        await filledCart(SHOP, [{ variantId: rose.id, qty: 1 }]),
        { contact, shipment: courier },
      ).expect(201);
      await payOrder(app.getHttpServer(), body.token as string).expect(201);
      const number = body.order.number as string;
      await as('florist')
        .post(`/orders/${number}/transitions`, { event: 'start_assembly' })
        .expect(200);
      return number;
    };

    it('rebuilds one creation row per machine from the current data with the migration backfill', async () => {
      const number = await paidCourierOrder();
      const [order] = await db
        .select()
        .from(orders)
        .where(eq(orders.number, number));
      const [payment] = await db
        .select()
        .from(payments)
        .where(eq(payments.orderId, order!.id));
      const [shipment] = await db
        .select()
        .from(shipments)
        .where(eq(shipments.orderId, order!.id));
      const history = await rowsOf(number);
      // More than the backfill writes: reading the real table would fail below.
      expect(history.length).toBeGreaterThan(4);

      const file = await readFile(
        new URL('../drizzle/0030_state_changes.sql', import.meta.url),
        'utf8',
      );
      const backfill = file
        .slice(file.indexOf('-- Backfill'))
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter(Boolean);
      expect(backfill.length).toBeGreaterThanOrEqual(5);

      class Rollback extends Error {}
      let rebuilt: StateChangeRow[] = [];
      let violations: Record<string, string[]> = {};
      await db
        .transaction(async (tx) => {
          // Temporary tables hide the real ones of the same name, so the
          // migration's SQL sees only this order. On the real tables it would
          // lock the history of every order and deadlock with the cleanup of
          // the spec files running in parallel (#218).
          await tx.execute(
            sql`create temp table orders on commit drop as select * from public.orders where id = ${order!.id}`,
          );
          await tx.execute(
            sql`create temp table payments on commit drop as select * from public.payments where order_id = ${order!.id}`,
          );
          await tx.execute(
            sql`create temp table shipments on commit drop as select * from public.shipments where order_id = ${order!.id}`,
          );
          await tx.execute(
            sql`create temp table state_changes (like public.state_changes including all) on commit drop`,
          );
          for (const statement of backfill) {
            await tx.execute(sql.raw(statement));
          }
          rebuilt = await tx
            .select()
            .from(stateChanges)
            .where(eq(stateChanges.orderId, order!.id));
          violations = await violatingEntities(tx);
          throw new Rollback();
        })
        .catch((error: unknown) => {
          if (!(error instanceof Rollback)) throw error;
        });

      const expected = [
        ['order', order!.id, 'state', order!.state, order!.placedAt],
        [
          'order',
          order!.id,
          'payment_state',
          order!.paymentState,
          order!.placedAt,
        ],
        ['payment', payment!.id, 'state', payment!.state, payment!.createdAt],
        [
          'shipment',
          shipment!.id,
          'state',
          shipment!.state,
          shipment!.createdAt,
        ],
      ] as const;
      expect(rebuilt).toHaveLength(expected.length);
      for (const [entityType, entityId, field, state, at] of expected) {
        const rows = rebuilt.filter(
          (r) =>
            r.entityType === entityType &&
            r.entityId === entityId &&
            r.field === field,
        );
        expect(rows).toHaveLength(1);
        const row = rows[0]!;
        expect(row).toMatchObject({
          previousState: null,
          nextState: state,
          event: null,
          userId: null,
        });
        // Version nibble 7, variant bits 10xx, creation time in the first 48 bits.
        expect(row.id).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
        // Both the backfill and the driver's Date drop the microseconds.
        const embedded = parseInt(row.id.replaceAll('-', '').slice(0, 12), 16);
        expect(embedded).toBe(at.getTime());
      }
      // Returns and refunds are read from the real tables, where the copy has
      // no history for them: only the copied entities are judged.
      const copied = new Set<string>(expected.map(([, entityId]) => entityId));
      for (const [name, entityIds] of Object.entries(violations)) {
        expect(
          entityIds.filter((id) => copied.has(id)),
          name,
        ).toEqual([]);
      }
      // The real history is untouched.
      expect(await rowsOf(number)).toEqual(history);
    });

    it('holds the history invariants on the live data of this file', async () => {
      await paidCourierOrder();
      await placedOrder();
      const ours = await ourEntityIds();
      const violations = await violatingEntities(db);
      for (const [name, entityIds] of Object.entries(violations)) {
        expect(
          entityIds.filter((id) => ours.has(id)),
          name,
        ).toEqual([]);
      }
    });
  });
});
