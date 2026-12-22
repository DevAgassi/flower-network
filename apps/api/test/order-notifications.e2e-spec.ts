// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { asc, eq, inArray, like, and, notLike } from 'drizzle-orm';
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
import { NotificationChannels } from '../src/notifications/notification-channels.js';
import { notifications } from '../src/notifications/notifications.schema.js';
import {
  orderAdjustments,
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import { PaymentExpiry } from '../src/orders/payment-expiry.service.js';
import { PickupExpiry } from '../src/orders/pickup-expiry.service.js';
import { PickupReminder } from '../src/orders/pickup-reminder.service.js';
import { payments } from '../src/payments/payments.schema.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import { payOrder, withPayment } from './payment-helpers.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** Every slug, SKU and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

const EMAIL = `e2e-ntf-${TAG}@example.com`;
const contact = {
  name: 'Olena Test',
  phone: '+380 44 000 00 00',
  email: EMAIL,
};
const pickup = { method: 'pickup' };
const courier = {
  method: 'courier',
  address: 'Khreshchatyk 1, apt 5, Kyiv',
  latitude: 50.46,
  longitude: 30.52,
};

describe('Order notifications (e2e)', () => {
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
    post: (url: string, body: object = {}) =>
      http()
        .post(url)
        .set('Authorization', `Bearer ${sessions[who]}`)
        .send(body),
  });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-ntf-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    sessions[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  const newVariant = async () => {
    const id = unique();
    const { body } = await as('owner')
      .post('/products', {
        name: `Flower ${id}`,
        slug: id,
        sku: id,
        price: '12000',
      })
      .expect(201);
    await http()
      .patch(`/products/${body.id}`)
      .set('Authorization', `Bearer ${sessions.owner}`)
      .send({ status: 'active' })
      .expect(200);
    return body.variants[0].id as string;
  };

  /** Places an order at SHOP; returns its response body. */
  const placed = async (
    body: object,
    status = 201,
  ): Promise<{
    token: string;
    order: { number: string; locale: string | null };
  }> => {
    const variantId = await newVariant();
    await receiveStock(db, app.get(StockLedger), SHOP, variantId, 20);
    const { body: cart } = await http()
      .post('/cart')
      .send({ locationId: SHOP })
      .expect(201);
    cartTokens.push(cart.token);
    await http()
      .put(`/cart/items/${variantId}`)
      .set('X-Cart-Token', cart.token)
      .send({ qty: 1 })
      .expect(200);
    const res = await http()
      .post('/orders')
      .set('X-Cart-Token', cart.token)
      .send(withPayment(body as { shipment?: unknown }))
      .expect(status);
    return res.body;
  };

  const orderId = async (number: string) =>
    (
      await db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.number, number))
    )[0]!.id;

  // The fiscal receipt mails of online payments (FSC-02) are in fiscal-online.
  const rowsOf = async (number: string) =>
    db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.orderId, await orderId(number)),
          notLike(notifications.template, 'order.fiscal_%'),
        ),
      )
      .orderBy(asc(notifications.createdAt));
  const templatesOf = async (number: string) =>
    (await rowsOf(number)).map((r) => r.template);

  const send = (number: string, event: string) =>
    as('florist').post(`/orders/${number}/transitions`, { event });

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
        phone: '+380 44 111 11 11',
        latitude: 50.45,
        longitude: 30.52,
        hours: [],
      })
    ).id;
    await staff('owner', 'owner', []);
    await staff('florist', 'florist', [SHOP]);
    await http()
      .put(`/locations/${SHOP}/delivery-zones`)
      .set('Authorization', `Bearer ${sessions.owner}`)
      .send({ zones: [{ radiusM: 5000, cost: '0' }] })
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
        // The notifications of the orders go with them (ON DELETE CASCADE).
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

  it('queues order.confirmed in the order locale for an in-store pickup', async () => {
    const { token, order } = await placed({
      contact,
      shipment: pickup,
      locale: 'uk',
    });
    expect(order.locale).toBe('uk');
    const rows = await rowsOf(order.number);
    expect(rows).toHaveLength(1);
    const id = await orderId(order.number);
    expect(rows[0]).toMatchObject({
      template: 'order.confirmed',
      locale: 'uk',
      recipient: EMAIL,
      dedupeKey: `order:${id}:confirm`,
    });
    expect(rows[0]!.variables).toMatchObject({
      number: order.number,
      method: 'pickup',
      storeName: `${TAG} shop`,
      storeAddress: 'Test street 1',
      total: '12000',
    });
    const url = (rows[0]!.variables as { orderUrl: string }).orderUrl;
    expect(url.endsWith(`/uk/orders/${encodeURIComponent(token)}`)).toBe(true);
    // The guest view carries the locale too.
    const guest = await http()
      .get('/orders/guest')
      .set('X-Order-Token', token)
      .expect(200);
    expect(guest.body.locale).toBe('uk');
  });

  it('stores no locale when none is sent and uses the default one', async () => {
    const { order } = await placed({ contact, shipment: pickup });
    expect(order.locale).toBeNull();
    const [row] = await rowsOf(order.number);
    expect(row!.locale).toBeTruthy();
    expect(row!.template).toBe('order.confirmed');
  });

  it('queues nothing for an order without an email', async () => {
    const { order } = await placed({
      contact: { name: contact.name, phone: contact.phone },
      shipment: pickup,
      locale: 'uk',
    });
    expect(await rowsOf(order.number)).toEqual([]);
  });

  it('writes to the phone of an order without an email when a phone channel is on', async () => {
    // Only the choice of the channel is replaced: a relay without an `sms`
    // channel may settle the row as failed, so its status says nothing here.
    const send = () => Promise.resolve();
    const enabled = vi
      .spyOn(app.get(NotificationChannels), 'enabled')
      .mockReturnValue([
        { name: 'email', address: 'email', send },
        { name: 'sms', address: 'phone', send },
      ]);
    try {
      const noEmail = { name: contact.name, phone: '067 123-45-67' };
      // Paid in the store: the checkout confirmed it, nobody checked the phone.
      const unpaid = await placed({ contact: noEmail, shipment: pickup });
      expect(await rowsOf(unpaid.order.number)).toEqual([]);
      const { token, order } = await placed({
        contact: noEmail,
        shipment: pickup,
        locale: 'uk',
        paymentMethod: 'online',
      });
      await payOrder(app.getHttpServer(), token).expect(201);
      const withEmail = await placed({ contact, shipment: pickup });
      const [row, ...more] = await rowsOf(order.number);
      expect(more).toEqual([]);
      expect(row).toMatchObject({
        template: 'order.confirmed',
        channel: 'sms',
        recipient: '+380671234567',
      });
      expect(
        (await rowsOf(withEmail.order.number)).map((r) => r.recipient),
      ).toEqual([EMAIL]);
    } finally {
      enabled.mockRestore();
    }
  });

  it('refuses an unsupported locale with 400', async () => {
    await placed({ contact, shipment: pickup, locale: 'xx-YY' }, 400);
  });

  it('walks a pickup: no mail for start_assembly and complete, one for mark_ready', async () => {
    // Paid online: only a paid order can be completed (POS-05).
    const { token, order } = await placed({
      contact,
      shipment: pickup,
      locale: 'en',
      paymentMethod: 'online',
    });
    await payOrder(app.getHttpServer(), token).expect(201);
    await send(order.number, 'start_assembly').expect(200);
    expect(await templatesOf(order.number)).toEqual(['order.confirmed']);
    await send(order.number, 'mark_ready').expect(200);
    const ready = (await rowsOf(order.number)).find(
      (r) => r.template === 'order.ready_for_pickup',
    )!;
    expect(ready.variables).toMatchObject({
      storeName: `${TAG} shop`,
      storePhone: '+380 44 111 11 11',
    });
    // A repeated transition is refused and adds nothing.
    await send(order.number, 'mark_ready').expect(409);
    await send(order.number, 'complete').expect(200);
    expect(await templatesOf(order.number)).toEqual([
      'order.confirmed',
      'order.ready_for_pickup',
    ]);
  });

  it('queues order.cancelled with reason store for a staff cancel', async () => {
    const { order } = await placed({ contact, shipment: pickup });
    await as('owner').post(`/orders/${order.number}/cancel`).expect(200);
    const row = (await rowsOf(order.number)).find(
      (r) => r.template === 'order.cancelled',
    )!;
    expect(row.variables).toMatchObject({ reason: 'store' });
    await as('owner').post(`/orders/${order.number}/cancel`).expect(409);
    expect(await templatesOf(order.number)).toHaveLength(2);
  });

  it('queues order.pickup_expired when the pickup is not collected', async () => {
    const { order } = await placed({ contact, shipment: pickup });
    await send(order.number, 'start_assembly').expect(200);
    await send(order.number, 'mark_ready').expect(200);
    const id = await orderId(order.number);
    await db
      .update(orders)
      .set({
        pickupExpiresAt: new Date(Date.now() - 60_000),
        pickupReminderAt: null,
      })
      .where(eq(orders.id, id));
    await app.get(PickupExpiry).expireDue(new Date());
    const row = (await rowsOf(order.number)).find(
      (r) => r.template === 'order.pickup_expired',
    )!;
    expect(row.variables).toMatchObject({ storeName: `${TAG} shop` });
    expect(row.dedupeKey).toBe(`order:${id}:expire_pickup`);
  });

  it('walks a courier order: confirmed after payment, in_delivery, delivered', async () => {
    const { token, order } = await placed({
      contact,
      shipment: courier,
      locale: 'uk',
    });
    // Online and unpaid: nothing yet.
    expect(await rowsOf(order.number)).toEqual([]);
    await payOrder(app.getHttpServer(), token).expect(201);
    expect(await templatesOf(order.number)).toEqual(['order.confirmed']);
    await send(order.number, 'start_assembly').expect(200);
    await send(order.number, 'dispatch').expect(200);
    await send(order.number, 'complete').expect(200);
    expect(await templatesOf(order.number)).toEqual([
      'order.confirmed',
      'order.in_delivery',
      'order.delivered',
    ]);
    const [confirmed] = await rowsOf(order.number);
    expect(confirmed!.variables).toMatchObject({ method: 'courier' });
  });

  it('queues order.cancelled with reason unpaid when the payment time runs out', async () => {
    const { order } = await placed({
      contact,
      shipment: courier,
      locale: 'uk',
    });
    const id = await orderId(order.number);
    await db
      .update(orders)
      .set({ paymentExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(orders.id, id));
    await app.get(PaymentExpiry).expireDue(new Date());
    const rows = await rowsOf(order.number);
    expect(rows.map((r) => r.template)).toEqual(['order.cancelled']);
    expect(rows[0]!.variables).toMatchObject({ reason: 'unpaid' });
    expect(rows[0]!.locale).toBe('uk');
  });

  describe('pickup reminder (NTF-04)', () => {
    const HOUR = 3_600_000;
    const MINUTE = 60_000;

    /** Places a pickup order and marks it ready; returns its number and id. */
    const readyPickup = async (body: object = { contact, locale: 'uk' }) => {
      const { order } = await placed({ ...body, shipment: pickup });
      await send(order.number, 'start_assembly').expect(200);
      await send(order.number, 'mark_ready').expect(200);
      const id = await orderId(order.number);
      const [row] = await db.select().from(orders).where(eq(orders.id, id));
      return { number: order.number, id, row: row! };
    };
    const reload = async (id: string) =>
      (await db.select().from(orders).where(eq(orders.id, id)))[0]!;
    const reminders = async (number: string) =>
      (await rowsOf(number)).filter(
        (r) => r.template === 'order.pickup_reminder',
      );

    it('sets the reminder 3 hours before the deadline of a 24 hour hold', async () => {
      const { row } = await readyPickup();
      expect(row.pickupReminderAt).not.toBeNull();
      const diff =
        row.pickupExpiresAt!.getTime() - row.pickupReminderAt!.getTime();
      expect(Math.abs(diff - 3 * HOUR)).toBeLessThanOrEqual(1000);
    });

    it('queues one reminder when it is due and none on a second run', async () => {
      const { number, id, row } = await readyPickup();
      await app.get(PickupReminder).remindDue(row.pickupReminderAt!);
      const rows = await reminders(number);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        template: 'order.pickup_reminder',
        locale: 'uk',
        recipient: EMAIL,
        dedupeKey: `order:${id}:pickup_reminder`,
      });
      expect(rows[0]!.variables).toMatchObject({
        pickupUntil: row.pickupExpiresAt!.toISOString(),
        storeName: `${TAG} shop`,
      });
      expect((await reload(id)).pickupReminderAt).toBeNull();
      await app.get(PickupReminder).remindDue(new Date(Date.now() + HOUR));
      expect(await reminders(number)).toHaveLength(1);
    });

    it('does nothing before the reminder is due', async () => {
      const { number, id, row } = await readyPickup();
      await app
        .get(PickupReminder)
        .remindDue(new Date(row.pickupReminderAt!.getTime() - MINUTE));
      expect(await reminders(number)).toEqual([]);
      expect((await reload(id)).pickupReminderAt?.getTime()).toBe(
        row.pickupReminderAt!.getTime(),
      );
    });

    it('queues nothing for an order without an email and clears the column', async () => {
      const { number, id, row } = await readyPickup({
        contact: { name: contact.name, phone: contact.phone },
      });
      await app.get(PickupReminder).remindDue(row.pickupReminderAt!);
      expect(await reminders(number)).toEqual([]);
      expect((await reload(id)).pickupReminderAt).toBeNull();
    });

    it('skips an order cancelled by staff before the reminder', async () => {
      const { number, row } = await readyPickup();
      await as('owner').post(`/orders/${number}/cancel`).expect(200);
      await app.get(PickupReminder).remindDue(row.pickupReminderAt!);
      expect(await reminders(number)).toEqual([]);
    });

    it('skips a completed order', async () => {
      const { order, token } = await placed({
        contact,
        shipment: pickup,
        paymentMethod: 'online',
      });
      await payOrder(app.getHttpServer(), token).expect(201);
      await send(order.number, 'start_assembly').expect(200);
      await send(order.number, 'mark_ready').expect(200);
      const id = await orderId(order.number);
      const { pickupReminderAt } = await reload(id);
      await send(order.number, 'complete').expect(200);
      await app.get(PickupReminder).remindDue(pickupReminderAt!);
      expect(await reminders(order.number)).toEqual([]);
    });

    it('drops a late reminder less than 15 minutes before the deadline', async () => {
      const { number, id, row } = await readyPickup();
      await app
        .get(PickupReminder)
        .remindDue(new Date(row.pickupExpiresAt!.getTime() - 10 * MINUTE));
      expect(await reminders(number)).toEqual([]);
      expect((await reload(id)).pickupReminderAt).toBeNull();
    });

    it('reminds 30 minutes before the deadline for a 1 hour hold', async () => {
      await db
        .update(locations)
        .set({ pickupHoldHours: 1 })
        .where(eq(locations.id, SHOP));
      try {
        const { number, row } = await readyPickup();
        const diff =
          row.pickupExpiresAt!.getTime() - row.pickupReminderAt!.getTime();
        expect(Math.abs(diff - 30 * MINUTE)).toBeLessThanOrEqual(1000);
        await app.get(PickupReminder).remindDue(row.pickupReminderAt!);
        expect(await reminders(number)).toHaveLength(1);
      } finally {
        await db
          .update(locations)
          .set({ pickupHoldHours: 24 })
          .where(eq(locations.id, SHOP));
      }
    });

    it('leaves a locked order for the next run', async () => {
      const { number, id, row } = await readyPickup();
      let release!: () => void;
      const hold = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const gotLock = new Promise<void>((resolve) => (locked = resolve));
      const holder = db.transaction(async (tx) => {
        await tx
          .select({ id: orders.id })
          .from(orders)
          .where(eq(orders.id, id))
          .for('update');
        locked();
        await hold;
      });
      await gotLock;
      try {
        await app.get(PickupReminder).remindDue(row.pickupReminderAt!);
        expect(await reminders(number)).toEqual([]);
        expect((await reload(id)).pickupReminderAt).not.toBeNull();
      } finally {
        release();
        await holder;
      }
      await app.get(PickupReminder).remindDue(row.pickupReminderAt!);
      expect(await reminders(number)).toHaveLength(1);
    });
  });
});
