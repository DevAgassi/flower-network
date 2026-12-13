// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like, sql } from 'drizzle-orm';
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
import { DATABASE, type Database } from '../src/database/database.module.js';
import {
  shipments,
  shippingRates,
} from '../src/fulfillment/fulfillment.schema.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { stockMovements } from '../src/inventory/inventory.schema.js';
import { StockLedger } from '../src/inventory/stock-ledger.service.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';
import {
  orderAdjustments,
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import { paymentEvents, payments } from '../src/payments/payments.schema.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import { cashOperations, cashShifts } from '../src/pos/pos.schema.js';
import { INVARIANTS } from '../src/seed/invariants.js';
import { payOrder } from './payment-helpers.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** Every slug, SKU, name and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

/**
 * Digits as letters (g–p, never a hex letter, so still unique). A name
 * searched for must have no digits: from 3 digits the pickup query also
 * searches phone digits, and digits of TAG matched another order's phone.
 */
const lettersOnly = (text: string) =>
  text.replace(/\d/g, (d) => 'ghijklmnop'[Number(d)]!);

const PRICE = '12000';

describe('POS pickup handover (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let STORE_A: string;
  let STORE_B: string;
  let STORE_C: string;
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
    patch: (url: string, body: object) =>
      http()
        .patch(url)
        .set('Authorization', `Bearer ${sessions[who]}`)
        .send(body),
  });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-handover-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    sessions[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  /** A priced active product with `qty` pieces at the store. */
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

  const digits = (n: number) => String(randomInt(10 ** (n - 1), 10 ** n));

  interface PickupOrder {
    number: string;
    token: string;
    variantId: string;
    contactName: string;
    contactPhone: string;
  }

  /**
   * An order placed through the cart for pickup at the store: `in_store`
   * (paid at the counter) unless `online` (paid online first), moved to
   * `ready_for_pickup` unless `ready` is false (then it stays `confirmed`).
   */
  const pickupOrder = async (
    locationId: string,
    options: {
      online?: boolean;
      ready?: boolean;
      recipient?: { name: string; phone: string };
      isAnonymous?: boolean;
      contactPhone?: string;
    } = {},
  ): Promise<PickupOrder> => {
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
    const contactName = `Buyer ${lettersOnly(unique())}`;
    const contactPhone =
      options.contactPhone ?? `+380 50 ${digits(3)} ${digits(2)} ${digits(2)}`;
    const { body } = await http()
      .post('/orders')
      .set('X-Cart-Token', cart.token)
      .send({
        contact: { name: contactName, phone: contactPhone },
        shipment: {
          method: 'pickup',
          ...(options.recipient ? { recipient: options.recipient } : {}),
          ...(options.isAnonymous ? { isAnonymous: true } : {}),
        },
        paymentMethod: options.online ? 'online' : 'in_store',
      })
      .expect(201);
    const number = body.order.number as string;
    if (options.online) {
      await payOrder(app.getHttpServer(), body.token).expect(201);
    }
    await as('owner')
      .post(`/orders/${number}/transitions`, { event: 'start_assembly' })
      .expect(200);
    if (options.ready !== false) {
      await as('owner')
        .post(`/orders/${number}/transitions`, { event: 'mark_ready' })
        .expect(200);
    }
    return { number, token: body.token, variantId, contactName, contactPhone };
  };

  const handover = (who: string, number: string, body: object = {}) =>
    as(who).post(`/pos/pickups/${number}/handover`, body);
  const cash = (amount = PRICE) => ({
    payment: { method: 'pos_cash', amount, cashDue: amount },
  });
  const card = (amount = PRICE) => ({
    payment: { method: 'pos_card', amount },
  });
  const pickups = (who: string, locationId: string, query = '') =>
    as(who).get(`/pos/locations/${locationId}/pickups${query}`);
  const numbersOf = (body: { items: { number: string }[] }) =>
    body.items.map((i) => i.number);

  const orderRow = async (number: string) =>
    (await db.select().from(orders).where(eq(orders.number, number)))[0]!;
  const paymentsOf = async (number: string) =>
    db
      .select()
      .from(payments)
      .where(eq(payments.orderId, (await orderRow(number)).id));
  const operationsOf = async (number: string) =>
    db
      .select()
      .from(cashOperations)
      .where(eq(cashOperations.orderId, (await orderRow(number)).id));
  const stateOf = async (number: string) => (await orderRow(number)).state;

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
    [STORE_A, STORE_B, STORE_C] = (
      await Promise.all([shop('a'), shop('b'), shop('c')])
    ).map((l) => l.id);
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
    await staff('florist', 'florist', [STORE_A, STORE_C]);
    await staff('courier', 'courier', [STORE_A]);
  });

  afterAll(async () => {
    if (!app) return;
    const locationIds = [STORE_A, STORE_B, STORE_C, WAREHOUSE].filter(Boolean);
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

  describe('store without an open shift', () => {
    it('hands over an order paid online without a shift: payment null', async () => {
      const order = await pickupOrder(STORE_C, { online: true });
      const { body } = await handover('florist', order.number).expect(200);
      expect(body.payment).toBeNull();
      expect(body.order).toMatchObject({
        number: order.number,
        state: 'completed',
        paymentState: 'paid',
        shipmentState: 'delivered',
      });
      expect(await paymentsOf(order.number)).toHaveLength(1);
      expect(await operationsOf(order.number)).toEqual([]);
    });

    it('refuses to take money: 409 shift_not_open, nothing written', async () => {
      const order = await pickupOrder(STORE_C);
      const { body } = await handover('florist', order.number, cash()).expect(
        409,
      );
      expect(body.code).toBe('shift_not_open');
      expect(await stateOf(order.number)).toBe('ready_for_pickup');
      expect(await paymentsOf(order.number)).toEqual([]);
    });
  });

  describe('GET /pos/locations/:id/pickups', () => {
    it('lists the ready orders of the store, oldest first, with outstanding and recipient', async () => {
      const recipient = {
        name: `Iryna Kovalenko-${TAG}`,
        phone: `+380 63 ${digits(3)} ${digits(2)} ${digits(2)}`,
      };
      const first = await pickupOrder(STORE_B, {
        recipient,
        isAnonymous: true,
      });
      const second = await pickupOrder(STORE_B, { online: true });
      const assembling = await pickupOrder(STORE_B, { ready: false });
      // A ready order at another store never shows up in this list.
      await pickupOrder(STORE_A);

      const { body } = await pickups('owner', STORE_B).expect(200);
      expect(numbersOf(body)).toEqual([first.number, second.number]);
      expect(numbersOf(body)).not.toContain(assembling.number);
      expect(body.nextCursor).toBeNull();
      expect(body.items[0]).toMatchObject({
        number: first.number,
        contactName: first.contactName,
        contactPhone: first.contactPhone,
        recipientName: recipient.name,
        recipientPhone: recipient.phone,
        isAnonymous: true,
        paymentMethod: 'in_store',
        paymentState: 'pending',
        total: PRICE,
        outstanding: PRICE,
        itemCount: 1,
      });
      expect(body.items[0].pickupExpiresAt).not.toBeNull();
      expect(body.items[0].placedAt).toEqual(expect.any(String));
      expect(body.items[1]).toMatchObject({
        paymentMethod: 'online',
        paymentState: 'paid',
        outstanding: '0',
        recipientName: null,
        recipientPhone: null,
        isAnonymous: false,
      });

      // Cursor pages, oldest first.
      const page1 = (await pickups('owner', STORE_B, '?limit=1').expect(200))
        .body;
      expect(numbersOf(page1)).toEqual([first.number]);
      expect(page1.nextCursor).not.toBeNull();
      const page2 = (
        await pickups(
          'owner',
          STORE_B,
          `?limit=1&cursor=${page1.nextCursor}`,
        ).expect(200)
      ).body;
      expect(numbersOf(page2)).toEqual([second.number]);
      expect(page2.nextCursor).toBeNull();
    });

    it('searches by number prefix, case-insensitive', async () => {
      const order = await pickupOrder(STORE_B);
      const { body } = await pickups(
        'owner',
        STORE_B,
        `?q=${order.number.slice(0, 8).toLowerCase()}`,
      ).expect(200);
      expect(numbersOf(body)).toContain(order.number);
      for (const item of body.items) {
        expect(
          item.number
            .toLowerCase()
            .startsWith(order.number.slice(0, 8).toLowerCase()),
        ).toBe(true);
      }
    });

    it('searches by the digits of a formatted contact phone', async () => {
      const a = digits(3);
      const b = digits(2);
      const order = await pickupOrder(STORE_B, {
        contactPhone: `+380 50 ${a} ${b} 77`,
      });
      const q = encodeURIComponent(`(050) ${a}-${b}`);
      const { body } = await pickups('owner', STORE_B, `?q=${q}`).expect(200);
      expect(numbersOf(body)).toEqual([order.number]);
    });

    it('searches by the recipient name and phone, and by the contact name', async () => {
      const a = digits(3);
      const b = digits(2);
      const nameTag = lettersOnly(TAG);
      const order = await pickupOrder(STORE_B, {
        recipient: {
          name: `Maryna Shevchenko ${nameTag}`,
          phone: `+380 66 ${a} ${b} 11`,
        },
      });
      const byName = await pickups(
        'owner',
        STORE_B,
        `?q=${encodeURIComponent(`shevchenko ${nameTag}`.toUpperCase())}`,
      ).expect(200);
      expect(numbersOf(byName.body)).toEqual([order.number]);
      const byPhone = await pickups(
        'owner',
        STORE_B,
        `?q=${encodeURIComponent(`66 ${a} ${b}`)}`,
      ).expect(200);
      expect(numbersOf(byPhone.body)).toEqual([order.number]);
      const byContact = await pickups(
        'owner',
        STORE_B,
        `?q=${encodeURIComponent(order.contactName)}`,
      ).expect(200);
      expect(numbersOf(byContact.body)).toEqual([order.number]);
    });

    it('treats % and _ in q as literal characters', async () => {
      await pickupOrder(STORE_B);
      const { body } = await pickups('owner', STORE_B, '?q=%25').expect(200);
      expect(body.items).toEqual([]);
    });

    it('validates q', async () => {
      await pickups('owner', STORE_B, '?q=').expect(400);
      await pickups('owner', STORE_B, `?q=${'x'.repeat(101)}`).expect(400);
    });

    it('403 for a store the user does not work at, 404 for a warehouse', async () => {
      await pickups('florist', STORE_B).expect(403);
      await pickups('owner', WAREHOUSE).expect(404);
      await pickups('owner', randomUUID()).expect(404);
    });

    it('403 for a courier (no pos:sell) and 401 without a session', async () => {
      await pickups('courier', STORE_A).expect(403);
      await http().get(`/pos/locations/${STORE_A}/pickups`).expect(401);
    });
  });

  describe('POST /pos/pickups/:number/handover', () => {
    let shiftId: string;

    beforeAll(async () => {
      const { body } = await as('florist')
        .post(`/pos/locations/${STORE_A}/shift`, { openingCash: '10000' })
        .expect(201);
      shiftId = body.id;
    });

    const summary = async () =>
      (await as('florist').get(`/pos/locations/${STORE_A}/shift`).expect(200))
        .body.current.summary;

    it('takes cash and hands over: order completed and paid, cash operation, stock sold with cost', async () => {
      const order = await pickupOrder(STORE_A);
      const before = await summary();
      const { body } = await handover('florist', order.number, cash()).expect(
        200,
      );
      expect(body.order).toMatchObject({
        number: order.number,
        state: 'completed',
        paymentState: 'paid',
        paymentTotal: PRICE,
        total: PRICE,
        shipmentState: 'delivered',
        shipment: { state: 'delivered' },
      });
      expect(body.payment).toMatchObject({
        method: 'pos_cash',
        amount: PRICE,
        state: 'completed',
      });

      const rows = await paymentsOf(order.number);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        method: 'pos_cash',
        provider: 'pos',
        state: 'completed',
        amount: BigInt(PRICE),
      });
      const operations = await operationsOf(order.number);
      expect(operations).toHaveLength(1);
      expect(operations[0]).toMatchObject({
        shiftId,
        kind: 'payment',
        method: 'cash',
        amount: BigInt(PRICE),
        paymentId: rows[0]!.id,
      });
      const after = await summary();
      expect(after.cashPayments.count).toBe(before.cashPayments.count + 1);
      expect(BigInt(after.cashPayments.amount)).toBe(
        BigInt(before.cashPayments.amount) + BigInt(PRICE),
      );

      const id = (await orderRow(order.number)).id;
      const movements = await db
        .select()
        .from(stockMovements)
        .where(eq(stockMovements.sourceId, id));
      expect(movements).toHaveLength(1);
      expect(movements[0]).toMatchObject({
        type: 'sale_online',
        qty: -1,
        variantId: order.variantId,
        locationId: STORE_A,
      });
      const view = (
        await as('owner').get(`/orders/${order.number}`).expect(200)
      ).body;
      expect(view.items[0]).toMatchObject({ cost: '100', unitCost: '100' });
    });

    it('takes a card payment into the card totals', async () => {
      const order = await pickupOrder(STORE_A);
      const before = await summary();
      const { body } = await handover('admin', order.number, card()).expect(
        200,
      );
      expect(body.payment).toMatchObject({ method: 'pos_card' });
      expect(body.order.state).toBe('completed');
      const operations = await operationsOf(order.number);
      expect(operations).toHaveLength(1);
      expect(operations[0]).toMatchObject({
        shiftId,
        method: 'card',
        amount: BigInt(PRICE),
      });
      const after = await summary();
      expect(after.cardPayments.count).toBe(before.cardPayments.count + 1);
    });

    it('hands over an order paid online with no body: payment null, no cash operation', async () => {
      const order = await pickupOrder(STORE_A, { online: true });
      const { body } = await handover('florist', order.number).expect(200);
      expect(body.payment).toBeNull();
      expect(body.order).toMatchObject({
        state: 'completed',
        paymentState: 'paid',
      });
      expect(await operationsOf(order.number)).toEqual([]);
      expect(await paymentsOf(order.number)).toHaveLength(1);
    });

    it('409 payment_required for an unpaid order without a payment; nothing written', async () => {
      const order = await pickupOrder(STORE_A);
      const { body } = await handover('florist', order.number).expect(409);
      expect(body.code).toBe('payment_required');
      expect(await stateOf(order.number)).toBe('ready_for_pickup');
      expect(await paymentsOf(order.number)).toEqual([]);
    });

    it('409 order_already_paid for a paid order with a payment in the body', async () => {
      const order = await pickupOrder(STORE_A, { online: true });
      const { body } = await handover('florist', order.number, cash()).expect(
        409,
      );
      expect(body.code).toBe('order_already_paid');
      expect(await stateOf(order.number)).toBe('ready_for_pickup');
      expect(await paymentsOf(order.number)).toHaveLength(1);
      expect(await operationsOf(order.number)).toEqual([]);
    });

    it('409 pos_total_changed with the outstanding total; nothing written', async () => {
      const order = await pickupOrder(STORE_A);
      const { body } = await handover(
        'florist',
        order.number,
        cash('11000'),
      ).expect(409);
      expect(body).toMatchObject({
        code: 'pos_total_changed',
        total: PRICE,
      });
      expect(await stateOf(order.number)).toBe('ready_for_pickup');
      expect(await paymentsOf(order.number)).toEqual([]);
      expect(await operationsOf(order.number)).toEqual([]);
    });

    it('409 pickup_not_ready for an order still assembling', async () => {
      const order = await pickupOrder(STORE_A, { ready: false });
      const { body } = await handover('florist', order.number, cash()).expect(
        409,
      );
      expect(body.code).toBe('pickup_not_ready');
      expect(body.message).toBe('The order is assembling');
      expect(await stateOf(order.number)).toBe('assembling');
      expect(await paymentsOf(order.number)).toEqual([]);
    });

    it('409 pickup_not_ready on a repeat: money is taken once', async () => {
      const order = await pickupOrder(STORE_A);
      await handover('florist', order.number, cash()).expect(200);
      const { body } = await handover('florist', order.number, cash()).expect(
        409,
      );
      expect(body.code).toBe('pickup_not_ready');
      expect(body.message).toBe('The order is completed');
      expect(await paymentsOf(order.number)).toHaveLength(1);
      expect(await operationsOf(order.number)).toHaveLength(1);
    });

    it('two handovers at once: one wins, one payment', async () => {
      const order = await pickupOrder(STORE_A);
      const results = await Promise.all([
        handover('florist', order.number, cash()),
        handover('admin', order.number, card()),
      ]);
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
      const loser = results.find((r) => r.status === 409)!;
      expect(loser.body.code).toBe('pickup_not_ready');
      expect(await paymentsOf(order.number)).toHaveLength(1);
      expect(await operationsOf(order.number)).toHaveLength(1);
      expect(await stateOf(order.number)).toBe('completed');
    });

    it('validates the body: 400', async () => {
      const order = await pickupOrder(STORE_A);
      for (const payment of [
        { method: 'online_card', amount: PRICE },
        { method: 'pos_cash', amount: '0' },
        { method: 'pos_cash', amount: '-1' },
        { method: 'pos_cash', amount: '12.5' },
        { method: 'pos_cash' },
      ]) {
        await handover('florist', order.number, { payment }).expect(400);
      }
      await http()
        .post('/pos/pickups/not-a-number/handover')
        .set('Authorization', `Bearer ${sessions.florist}`)
        .send({})
        .expect(400);
      expect(await stateOf(order.number)).toBe('ready_for_pickup');
    });

    it('404 for an unknown number; 403 for another store and for a courier', async () => {
      await handover('florist', 'R000000000', cash()).expect(404);
      const other = await pickupOrder(STORE_B);
      await handover('florist', other.number, cash()).expect(403);
      expect(await stateOf(other.number)).toBe('ready_for_pickup');
      const mine = await pickupOrder(STORE_A);
      await handover('courier', mine.number, cash()).expect(403);
      expect(await stateOf(mine.number)).toBe('ready_for_pickup');
      await http()
        .post(`/pos/pickups/${mine.number}/handover`)
        .send({})
        .expect(401);
    });

    it('keeps the invariants for the orders handed over here', async () => {
      const ours = (
        await db
          .select({ id: orders.id })
          .from(orders)
          .where(inArray(orders.locationId, [STORE_A, STORE_B, STORE_C]))
      ).map((o) => o.id);
      for (const name of [
        'completed_orders_are_paid',
        'counter_payments_on_in_store_orders',
      ]) {
        const invariant = INVARIANTS.find((i) => i.name === name)!;
        const result = await db.execute<Record<string, unknown>>(
          sql`select v.* from (${invariant.query}) v`,
        );
        const mine = result.rows.filter((r) =>
          ours.includes((r.id ?? r.order_id) as string),
        );
        expect(mine, name).toEqual([]);
      }
    });
  });

  describe('POST /orders/:number/transitions complete', () => {
    it('refuses an unpaid in-store order: 409 payment_required, state unchanged', async () => {
      const order = await pickupOrder(STORE_A);
      const { body } = await as('owner')
        .post(`/orders/${order.number}/transitions`, { event: 'complete' })
        .expect(409);
      expect(body.code).toBe('payment_required');
      expect(body.message).toBe(
        'Take the payment before handing the order over',
      );
      expect(await stateOf(order.number)).toBe('ready_for_pickup');
      expect((await orderRow(order.number)).shipmentState).toBe('ready');
      expect(await paymentsOf(order.number)).toEqual([]);
    });

    it('checks the state machine first: the message names the state', async () => {
      const order = await pickupOrder(STORE_A, { ready: false });
      const { body } = await as('owner')
        .post(`/orders/${order.number}/transitions`, { event: 'complete' })
        .expect(409);
      expect(body.message).toBe(
        'Cannot apply complete to an order that is assembling',
      );
    });

    it('still completes an order paid online', async () => {
      const order = await pickupOrder(STORE_A, { online: true });
      await as('owner')
        .post(`/orders/${order.number}/transitions`, { event: 'complete' })
        .expect(200);
      expect(await stateOf(order.number)).toBe('completed');
    });
  });
});
