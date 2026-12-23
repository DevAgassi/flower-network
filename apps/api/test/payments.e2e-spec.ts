// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like, or } from 'drizzle-orm';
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
import { stockReservations } from '../src/inventory/inventory.schema.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';
import {
  ONLINE_PAYMENT_HOLD_MINUTES,
  PaymentExpiry,
} from '../src/orders/payment-expiry.service.js';
import {
  orderAdjustments,
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import { FakePaymentProvider } from '../src/payments/fake-payment.provider.js';
import { LiqPayProvider } from '../src/payments/liqpay-payment.provider.js';
import {
  type CreatePaymentInput,
  InvalidWebhookError,
  PAYMENT_PROVIDER_LIST,
  type PaymentProvider,
  type ProviderPaymentResult,
  type ProviderStatus,
} from '../src/payments/payment-provider.js';
import {
  PAYMENT_EVENT_PAYLOAD_RETENTION_DAYS,
  PaymentEventRetention,
} from '../src/payments/payment-event-retention.service.js';
import { PaymentReconciliation } from '../src/payments/payment-reconciliation.service.js';
import { PaymentsService } from '../src/payments/payments.service.js';
import { paymentEvents, payments } from '../src/payments/payments.schema.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import { SettingsService } from '../src/settings/settings.service.js';
import { payOrder } from './payment-helpers.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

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

/** A provider whose answer the test controls. */
class TestProvider implements PaymentProvider {
  readonly name = 'test';
  readonly currencies = ['*'];
  calls = 0;
  inputs: CreatePaymentInput[] = [];
  behave: (input: CreatePaymentInput) => Promise<ProviderPaymentResult> = (
    input,
  ) =>
    Promise.resolve({
      status: 'completed',
      providerRef: `t_${input.paymentId}`,
    });

  createPayment(input: CreatePaymentInput): Promise<ProviderPaymentResult> {
    this.calls += 1;
    this.inputs.push(input);
    return this.behave(input);
  }

  parseWebhook(): never {
    throw new InvalidWebhookError();
  }

  reset(): void {
    this.calls = 0;
    this.inputs = [];
    this.behave = (input) =>
      Promise.resolve({
        status: 'completed',
        providerRef: `t_${input.paymentId}`,
      });
  }
}

/** The test keys of the LiqPay provider under test. */
const LIQPAY_PRIVATE = 'test_private';
const liqpay = new LiqPayProvider({
  publicKey: 'test_public',
  privateKey: LIQPAY_PRIVATE,
  sandbox: false,
  apiPublicUrl: 'http://localhost:3001',
});

/** `data` and `signature` the way LiqPay builds them (independent of the provider code). */
function liqpayForm(
  params: Record<string, unknown>,
  privateKey = LIQPAY_PRIVATE,
) {
  const data = Buffer.from(JSON.stringify(params)).toString('base64');
  const signature = createHash('sha1')
    .update(privateKey + data + privateKey)
    .digest('base64');
  return { data, signature };
}

/** Minor units as LiqPay sends them: a JSON number in major units. */
const liqpayAmount = (minor: string) => Number(BigInt(minor)) / 100;

describe('Payments (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let OTHER_SHOP: string;
  let counter = 0;
  const provider = new TestProvider();
  const eventKeys: string[] = [];
  let liqpayCounter = 0;
  let currency: string;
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
  const pay = (token: string) => payOrder(app.getHttpServer(), token);
  const payWith = (token: string, body: object) => pay(token).send(body);

  /** Posts a LiqPay webhook for `paymentId`; returns the supertest request. */
  const liqpayWebhook = (
    paymentId: string,
    total: string,
    extra: Record<string, unknown> = {},
    status = 'success',
    privateKey = LIQPAY_PRIVATE,
  ) => {
    const liqpayId = `${Date.now()}${++liqpayCounter}`;
    eventKeys.push(`${liqpayId}:${status}`);
    const params = {
      status,
      order_id: paymentId,
      payment_id: Number(liqpayId),
      amount: liqpayAmount(total),
      currency,
      ...extra,
    };
    return {
      params,
      send: () =>
        http()
          .post('/payments/webhooks/liqpay')
          .type('form')
          .send(liqpayForm(params, privateKey)),
    };
  };
  const eventsOf = (paymentId: string) =>
    db
      .select()
      .from(paymentEvents)
      .where(eq(paymentEvents.paymentId, paymentId));

  /** An online order with an open LiqPay attempt; returns its ids. */
  const liqpayAttempt = async () => {
    const order = await onlineOrder();
    const { body } = await payWith(order.token, {
      provider: 'liqpay',
      locale: 'uk',
    }).expect(201);
    return { ...order, paymentId: body.id as string, payment: body };
  };
  const guest = async (token: string) =>
    (await http().get('/orders/guest').set('X-Order-Token', token).expect(200))
      .body;

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-payments-${who}-${randomUUID()}@example.com`,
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
    await as('owner')
      .patch(`/products/${body.id}`, { status: 'active' })
      .expect(200);
    return body.variants[0].id as string;
  };

  /** A cart of one stocked rose at `locationId`; returns its token. */
  const filledCart = async (locationId: string): Promise<string> => {
    const variantId = await newVariant();
    await receiveStock(db, app.get(StockLedger), locationId, variantId, 20);
    const { body } = await http()
      .post('/cart')
      .send({ locationId })
      .expect(201);
    const token = body.token as string;
    cartTokens.push(token);
    await http()
      .put(`/cart/items/${variantId}`)
      .set('X-Cart-Token', token)
      .send({ qty: 2 })
      .expect(200);
    return token;
  };

  const place = async (
    shipment: object,
    paymentMethod: 'online' | 'in_store',
    locationId = SHOP,
  ) =>
    http()
      .post('/orders')
      .set('X-Cart-Token', await filledCart(locationId))
      .send({ contact, shipment, paymentMethod });

  /** Places an order and checks the status; returns the response. */
  const placed = async (
    shipment: object,
    paymentMethod: 'online' | 'in_store',
    status: number,
    locationId = SHOP,
  ) => {
    const res = await place(shipment, paymentMethod, locationId);
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return res;
  };

  /** An online pickup order, still waiting for its payment. */
  const onlineOrder = async (shipment: object = pickup, locationId = SHOP) => {
    const { body } = await placed(shipment, 'online', 201, locationId);
    return {
      number: body.order.number as string,
      token: body.token as string,
      total: body.order.total as string,
    };
  };

  const rowOf = async (number: string) =>
    (await db.select().from(orders).where(eq(orders.number, number)))[0]!;
  const paymentsOf = async (number: string) =>
    db
      .select()
      .from(payments)
      .where(eq(payments.orderId, (await rowOf(number)).id));

  /** The history of an order as `[previous, next, event, actor]` steps of one machine. */
  const stepsOf = async (
    number: string,
    entityType: string,
    field: string,
    entityId?: string,
  ) => {
    const items = (
      await as('owner').get(`/orders/${number}/history`).expect(200)
    ).body.items as {
      entityType: string;
      entityId: string;
      field: string;
      previousState: string | null;
      nextState: string;
      event: string | null;
      actor: unknown;
    }[];
    return items
      .filter(
        (i) =>
          i.entityType === entityType &&
          i.field === field &&
          (entityId === undefined || i.entityId === entityId),
      )
      .map((i) => [i.previousState, i.nextState, i.event, i.actor]);
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_PROVIDER_LIST)
      .useValue([provider, liqpay])
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    currency = (await app.get(SettingsService).get()).currency;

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
    await staff('florist', 'florist', [SHOP]);
    for (const id of [SHOP, OTHER_SHOP]) {
      await http()
        .put(`/locations/${id}/delivery-zones`)
        .set('Authorization', `Bearer ${sessions.owner}`)
        .send({ zones: [{ radiusM: 5000, cost: '0' }] })
        .expect(200);
    }
  });

  beforeEach(() => provider.reset());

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
        const ourPayments = (
          await db
            .select({ id: payments.id })
            .from(payments)
            .where(inArray(payments.orderId, ours))
        ).map((p) => p.id);
        if (ourPayments.length || eventKeys.length) {
          await db
            .delete(paymentEvents)
            .where(
              or(
                ourPayments.length
                  ? inArray(paymentEvents.paymentId, ourPayments)
                  : undefined,
                eventKeys.length
                  ? inArray(paymentEvents.eventKey, eventKeys)
                  : undefined,
              ),
            );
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
      }
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ids));
      await db.delete(products).where(inArray(products.id, ids));
    }
    await app.close();
  });

  it('lists the payment methods publicly', async () => {
    const { body } = await http().get('/payments/methods').expect(200);
    expect(body).toEqual({
      methods: ['online', 'in_store'],
      providers: ['test', 'liqpay'],
    });
  });

  describe('placement', () => {
    it('confirms an in_store pickup order at once', async () => {
      const { body } = await placed(pickup, 'in_store', 201);
      expect(body.order).toMatchObject({
        state: 'confirmed',
        paymentMethod: 'in_store',
        paymentState: 'pending',
        paymentExpiresAt: null,
      });
      expect(await paymentsOf(body.order.number)).toHaveLength(0);
    });

    it('refuses in_store for a courier order', async () => {
      const res = await placed(courier, 'in_store', 400);
      expect(JSON.stringify(res.body)).toContain(
        'Paying in the store is only for pickup orders',
      );
    });

    it('requires a payment method', async () => {
      await http()
        .post('/orders')
        .set('X-Cart-Token', await filledCart(SHOP))
        .send({ contact, shipment: pickup })
        .expect(400);
    });

    it('holds an online order for about 15 minutes', async () => {
      const { body } = await placed(pickup, 'online', 201);
      expect(body.order).toMatchObject({
        state: 'placed',
        paymentMethod: 'online',
        paymentState: 'pending',
        paymentTotal: '0',
      });
      const hold =
        Date.parse(body.order.paymentExpiresAt) -
        Date.parse(body.order.placedAt);
      expect(hold).toBe(ONLINE_PAYMENT_HOLD_MINUTES * 60_000);
      expect(await paymentsOf(body.order.number)).toHaveLength(0);
    });

    it('places a courier order online and keeps it unconfirmed until paid', async () => {
      const { body } = await placed(courier, 'online', 201);
      expect(body.order).toMatchObject({
        state: 'placed',
        paymentMethod: 'online',
      });
    });
  });

  describe('paying', () => {
    it('completes, pays and confirms the order; a second start is a 409', async () => {
      const { number, token, total } = await onlineOrder();
      const { body } = await pay(token).expect(201);
      expect(body).toMatchObject({
        method: 'online_card',
        amount: total,
        state: 'completed',
        redirectUrl: null,
      });
      expect(body.settledAt).not.toBeNull();
      expect(body).not.toHaveProperty('provider');
      expect(await guest(token)).toMatchObject({
        state: 'confirmed',
        paymentState: 'paid',
        paymentTotal: total,
        paymentExpiresAt: null,
      });
      await pay(token).expect(409);
      expect(await paymentsOf(number)).toHaveLength(1);
      expect(provider.calls).toBe(1);
      // The provider session may not outlive the order's deadline.
      expect(provider.inputs[0]!.expiresAt.getTime()).toBeGreaterThan(
        Date.now(),
      );
    });

    it('answers 400 for a bad token header and 404 for an unknown token', async () => {
      await http().post('/orders/guest/payments').expect(400);
      await pay('not a token').expect(400);
      await pay('A'.repeat(43)).expect(404);
    });

    it('answers 409 for an order paid in the store', async () => {
      const { body } = await placed(pickup, 'in_store', 201);
      await pay(body.token).expect(409);
      expect(provider.calls).toBe(0);
    });

    it('marks the order failed when the provider says failed, and a retry pays', async () => {
      const { number, token, total } = await onlineOrder();
      provider.behave = () =>
        Promise.resolve({
          status: 'failed',
          providerRef: null,
          reason: 'declined',
        });
      const failed = await pay(token).expect(201);
      expect(failed.body.state).toBe('failed');
      expect(await guest(token)).toMatchObject({
        state: 'placed',
        paymentState: 'failed',
        paymentTotal: '0',
      });
      expect((await rowOf(number)).paymentExpiresAt).not.toBeNull();

      provider.reset();
      const retry = await pay(token).expect(201);
      expect(retry.body.state).toBe('completed');
      expect(await guest(token)).toMatchObject({
        state: 'confirmed',
        paymentState: 'paid',
        paymentTotal: total,
      });
      expect((await paymentsOf(number)).map((p) => p.state).sort()).toEqual([
        'completed',
        'failed',
      ]);
    });

    it('answers 502 and records a failed attempt when the provider throws', async () => {
      const { number, token } = await onlineOrder();
      provider.behave = () => Promise.reject(new Error('connection reset'));
      await pay(token).expect(502);
      expect((await paymentsOf(number)).map((p) => p.state)).toEqual([
        'failed',
      ]);
      expect(await guest(token)).toMatchObject({ paymentState: 'failed' });
      provider.reset();
      await pay(token).expect(201);
      expect(await guest(token)).toMatchObject({ paymentState: 'paid' });
    });

    it('calls the provider once for two concurrent starts', async () => {
      const { number, token, total } = await onlineOrder();
      provider.behave = async (input) => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return { status: 'completed', providerRef: `t_${input.paymentId}` };
      };
      const results = await Promise.all([pay(token), pay(token)]);
      expect(results.map((r) => r.status)).toEqual([201, 201]);
      expect(results[0]!.body.id).toBe(results[1]!.body.id);
      expect(provider.calls).toBe(1);
      const rows = await paymentsOf(number);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ state: 'completed' });
      expect(await guest(token)).toMatchObject({
        state: 'confirmed',
        paymentState: 'paid',
        paymentTotal: total,
      });
    });

    it('returns the redirect of a pending payment and the same one when repeated', async () => {
      const { number, token, total } = await onlineOrder();
      provider.behave = (input) =>
        Promise.resolve({
          status: 'pending',
          providerRef: `t_${input.paymentId}`,
          redirectUrl: `https://pay.example/${input.paymentId}`,
        });
      const first = await pay(token).expect(201);
      expect(first.body).toMatchObject({ state: 'pending' });
      expect(first.body.redirectUrl).toBe(
        `https://pay.example/${first.body.id}`,
      );
      const again = await pay(token).expect(201);
      expect(again.body.id).toBe(first.body.id);
      expect(again.body.redirectUrl).toBe(first.body.redirectUrl);
      expect(provider.calls).toBe(1);
      expect(await paymentsOf(number)).toHaveLength(1);
      expect(await guest(token)).toMatchObject({
        state: 'placed',
        paymentState: 'pending',
        paymentTotal: '0',
      });

      // The webhook of PAY-02 will call `settle`: twice is the same as once.
      const payments = app.get(PaymentsService);
      const done = await payments.settle(first.body.id, {
        status: 'completed',
        providerRef: null,
      });
      expect(done.state).toBe('completed');
      const second = await payments.settle(first.body.id, {
        status: 'completed',
        providerRef: null,
      });
      expect(second.settledAt).toEqual(done.settledAt);
      const late = await payments.settle(first.body.id, {
        status: 'failed',
        providerRef: null,
        reason: 'late',
      });
      expect(late.state).toBe('completed');
      expect(await guest(token)).toMatchObject({
        state: 'confirmed',
        paymentState: 'paid',
        paymentTotal: total,
      });
    });
  });

  describe('confirm and expiry', () => {
    it('refuses a staff confirm of an unpaid online order', async () => {
      const { number } = await onlineOrder();
      const res = await as('owner')
        .post(`/orders/${number}/transitions`, { event: 'confirm' })
        .expect(409);
      expect(res.body.message).toContain('online payment');
      expect((await rowOf(number)).state).toBe('placed');
    });

    it('cancels an unpaid order past its deadline and releases the stock; a paid one stays', async () => {
      const unpaid = await onlineOrder();
      const paid = await onlineOrder();
      await pay(paid.token).expect(201);
      const inStore = await placed(pickup, 'in_store', 201);
      const past = new Date(Date.now() - 60_000);
      const unpaidRow = await rowOf(unpaid.number);
      await db
        .update(orders)
        .set({ paymentExpiresAt: past })
        .where(eq(orders.id, unpaidRow.id));

      const active = () =>
        db
          .select()
          .from(stockReservations)
          .where(eq(stockReservations.sourceId, unpaidRow.id));
      expect((await active()).map((r) => r.state)).toEqual(['active']);

      const expired = await app.get(PaymentExpiry).expireDue(new Date());
      expect(expired).toBeGreaterThanOrEqual(1);
      expect(await rowOf(unpaid.number)).toMatchObject({
        state: 'cancelled',
        paymentState: 'pending',
      });
      expect((await active()).map((r) => r.state)).toEqual(['released']);
      // The sweep is the system: its history row has no actor.
      const history = (
        await as('owner').get(`/orders/${unpaid.number}/history`).expect(200)
      ).body.items;
      expect(
        history.find(
          (i: { entityType: string; event: string }) =>
            i.entityType === 'order' && i.event === 'cancel',
        ),
      ).toMatchObject({
        entityType: 'order',
        field: 'state',
        previousState: 'placed',
        nextState: 'cancelled',
        event: 'cancel',
        actor: null,
      });
      expect(await rowOf(paid.number)).toMatchObject({
        state: 'confirmed',
        paymentState: 'paid',
      });
      expect((await rowOf(inStore.body.order.number)).state).toBe('confirmed');
      // Nothing left to pay for the cancelled order.
      await pay(unpaid.token).expect(409);
    });

    it('does not let a payment start after the deadline', async () => {
      const { number, token } = await onlineOrder();
      await db
        .update(orders)
        .set({ paymentExpiresAt: new Date(Date.now() - 1000) })
        .where(eq(orders.id, (await rowOf(number)).id));
      await pay(token).expect(409);
      expect(provider.calls).toBe(0);
    });
  });

  describe('providers', () => {
    it('opens a LiqPay checkout with a signed link back to the order page', async () => {
      const { token, total, payment } = await liqpayAttempt();
      expect(payment).toMatchObject({ state: 'pending', amount: total });
      const url = new URL(payment.redirectUrl);
      expect(url.origin + url.pathname).toBe(
        'https://www.liqpay.ua/api/3/checkout',
      );
      const data = url.searchParams.get('data')!;
      const decoded = JSON.parse(Buffer.from(data, 'base64').toString());
      expect(decoded).toMatchObject({
        version: 3,
        public_key: 'test_public',
        action: 'pay',
        currency,
        order_id: payment.id,
        language: 'uk',
        server_url: 'http://localhost:3001/payments/webhooks/liqpay',
      });
      expect(decoded.amount).toBe(Number(total) / 100);
      expect(decoded.result_url).toBe(
        `http://localhost:3000/uk/orders/${token}?payment=return`,
      );
      expect(url.searchParams.get('signature')).toBe(
        createHash('sha1')
          .update(LIQPAY_PRIVATE + data + LIQPAY_PRIVATE)
          .digest('base64'),
      );
      // The same attempt comes back, whatever provider is asked for.
      const again = await payWith(token, { provider: 'test' }).expect(201);
      expect(again.body.id).toBe(payment.id);
    });

    it('refuses an unknown provider or locale and defaults to the first provider', async () => {
      const { token } = await onlineOrder();
      await payWith(token, { provider: 'nope' }).expect(400);
      await payWith(token, { locale: 'xx' }).expect(400);
      expect(provider.calls).toBe(0);
      const ok = await payWith(token, {}).expect(201);
      expect(ok.body.state).toBe('completed');
      expect(provider.calls).toBe(1);
    });

    it('accepts a start without a body', async () => {
      const { token } = await onlineOrder();
      await pay(token).expect(201);
      expect(provider.calls).toBe(1);
    });
  });

  describe('webhooks', () => {
    it('completes the payment, confirms the order and stores one event; a repeat changes nothing', async () => {
      const { token, total, paymentId, number } = await liqpayAttempt();
      const hook = liqpayWebhook(paymentId, total);
      await hook.send().expect(200, { received: true });
      expect(await guest(token)).toMatchObject({
        state: 'confirmed',
        paymentState: 'paid',
        paymentTotal: total,
      });
      const [payment] = await paymentsOf(number);
      expect(payment).toMatchObject({
        state: 'completed',
        providerRef: String(hook.params.payment_id),
      });
      const history = (
        await as('owner').get(`/orders/${number}/history`).expect(200)
      ).body.items as Record<string, unknown>[];
      const picked = (entityType: string, field: string) =>
        history
          .filter((i) => i.entityType === entityType && i.field === field)
          .map((i) => [i.previousState, i.nextState, i.event, i.actor]);
      expect(picked('payment', 'state')).toEqual([
        [null, 'pending', null, null],
        ['pending', 'completed', 'completed', null],
      ]);
      expect(picked('order', 'payment_state')).toEqual([
        [null, 'pending', null, null],
        ['pending', 'paid', 'pay', null],
      ]);
      expect(picked('order', 'state')).toEqual([
        [null, 'placed', null, null],
        ['placed', 'confirmed', 'confirm', null],
      ]);
      const events = await eventsOf(paymentId);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        provider: 'liqpay',
        status: 'success',
        outcome: 'completed',
      });

      await hook.send().expect(200, { received: true });
      expect(await eventsOf(paymentId)).toHaveLength(1);
      expect(await guest(token)).toMatchObject({ paymentTotal: total });
      // A late failure for the same attempt is stored but cannot undo it.
      await liqpayWebhook(paymentId, total, {}, 'failure').send().expect(200);
      expect(await eventsOf(paymentId)).toHaveLength(2);
      expect((await paymentsOf(number))[0]!.state).toBe('completed');
    });

    it('marks the attempt failed on a failure webhook and lets the customer pay again', async () => {
      const { token, paymentId, total, number } = await liqpayAttempt();
      await liqpayWebhook(
        paymentId,
        total,
        { err_code: 'card_declined', err_description: 'declined' },
        'failure',
      )
        .send()
        .expect(200);
      expect(await guest(token)).toMatchObject({
        state: 'placed',
        paymentState: 'failed',
        paymentTotal: '0',
      });
      const retry = await payWith(token, { provider: 'liqpay' }).expect(201);
      expect(retry.body.id).not.toBe(paymentId);
      expect(retry.body.state).toBe('pending');
      expect((await paymentsOf(number)).map((p) => p.state).sort()).toEqual([
        'failed',
        'pending',
      ]);
    });

    it('writes the history of a failed attempt and of the retry that pays', async () => {
      const { token, paymentId, total, number } = await liqpayAttempt();
      await liqpayWebhook(paymentId, total, {}, 'failure').send().expect(200);
      expect(await stepsOf(number, 'payment', 'state', paymentId)).toEqual([
        [null, 'pending', null, null],
        ['pending', 'failed', 'failed', null],
      ]);
      expect(await stepsOf(number, 'order', 'payment_state')).toEqual([
        [null, 'pending', null, null],
        ['pending', 'failed', 'fail', null],
      ]);

      const retry = await payWith(token, { provider: 'test' }).expect(201);
      expect(retry.body.state).toBe('completed');
      const retryId = retry.body.id as string;
      expect(await stepsOf(number, 'payment', 'state', retryId)).toEqual([
        [null, 'pending', null, null],
        ['pending', 'completed', 'completed', null],
      ]);
      // The failed attempt keeps its own chain.
      expect(await stepsOf(number, 'payment', 'state', paymentId)).toHaveLength(
        2,
      );
      expect(await stepsOf(number, 'order', 'payment_state')).toEqual([
        [null, 'pending', null, null],
        ['pending', 'failed', 'fail', null],
        ['failed', 'paid', 'pay', null],
      ]);
      expect(await stepsOf(number, 'order', 'state')).toEqual([
        [null, 'placed', null, null],
        ['placed', 'confirmed', 'confirm', null],
      ]);
    });

    it('records a success that arrives after a failure of the same attempt', async () => {
      const { token, paymentId, total, number } = await liqpayAttempt();
      await liqpayWebhook(paymentId, total, {}, 'failure').send().expect(200);
      expect((await paymentsOf(number))[0]!.state).toBe('failed');
      // The customer retried on LiqPay's page with another card: the money
      // was taken, so the failed attempt becomes completed.
      await liqpayWebhook(paymentId, total).send().expect(200);
      expect((await paymentsOf(number))[0]!.state).toBe('completed');
      expect(await guest(token)).toMatchObject({
        state: 'confirmed',
        paymentState: 'paid',
        paymentTotal: total,
      });
    });

    it('chains the history of a success that follows a failure of the same payment', async () => {
      const { paymentId, total, number } = await liqpayAttempt();
      await liqpayWebhook(paymentId, total, {}, 'failure').send().expect(200);
      await liqpayWebhook(paymentId, total).send().expect(200);
      expect(await stepsOf(number, 'payment', 'state', paymentId)).toEqual([
        [null, 'pending', null, null],
        ['pending', 'failed', 'failed', null],
        ['failed', 'completed', 'completed', null],
      ]);
      expect(await stepsOf(number, 'order', 'payment_state')).toEqual([
        [null, 'pending', null, null],
        ['pending', 'failed', 'fail', null],
        ['failed', 'paid', 'pay', null],
      ]);
    });

    it('keeps a pending status and an ignored one away from the payment', async () => {
      const { paymentId, total, number } = await liqpayAttempt();
      await liqpayWebhook(paymentId, total, {}, 'processing')
        .send()
        .expect(200);
      await liqpayWebhook(paymentId, total, {}, 'reversed').send().expect(200);
      // `sandbox` pays only when LIQPAY_SANDBOX is on.
      await liqpayWebhook(paymentId, total, {}, 'sandbox').send().expect(200);
      const outcomes = (await eventsOf(paymentId)).map((e) => e.outcome).sort();
      expect(outcomes).toEqual(['ignored', 'ignored', 'pending']);
      expect((await paymentsOf(number))[0]!.state).toBe('pending');
    });

    it('answers 400 and stores nothing for a bad signature or payload', async () => {
      const { paymentId, total, number } = await liqpayAttempt();
      const before = eventKeys.length;
      await liqpayWebhook(paymentId, total, {}, 'success', 'wrong_key')
        .send()
        .expect(400);
      await http()
        .post('/payments/webhooks/liqpay')
        .type('form')
        .send({ data: 'e30=', signature: 'x' })
        .expect(400);
      await http().post('/payments/webhooks/liqpay').send({}).expect(400);
      await http().post('/payments/webhooks/liqpay').expect(400);
      expect(eventKeys.length).toBeGreaterThan(before);
      expect(await eventsOf(paymentId)).toHaveLength(0);
      expect((await paymentsOf(number))[0]!.state).toBe('pending');
    });

    it('stores an event for an unknown payment as ignored', async () => {
      const key = eventKeys.length;
      await liqpayWebhook(randomUUID(), '1000').send().expect(200);
      await liqpayWebhook('not-a-uuid', '1000').send().expect(200);
      const stored = await db
        .select()
        .from(paymentEvents)
        .where(inArray(paymentEvents.eventKey, eventKeys.slice(key)));
      expect(stored).toHaveLength(2);
      for (const event of stored) {
        expect(event).toMatchObject({ paymentId: null, outcome: 'ignored' });
      }
    });

    it('stores a mismatching amount or currency and does not settle', async () => {
      const { paymentId, total, number, token } = await liqpayAttempt();
      await liqpayWebhook(paymentId, String(BigInt(total) - 100n))
        .send()
        .expect(200);
      await liqpayWebhook(paymentId, total, { currency: 'XXX' })
        .send()
        .expect(200);
      expect((await eventsOf(paymentId)).map((e) => e.outcome)).toEqual([
        'mismatch',
        'mismatch',
      ]);
      expect((await paymentsOf(number))[0]!.state).toBe('pending');
      expect(await guest(token)).toMatchObject({ paymentTotal: '0' });
    });

    it('treats a payment of another provider as unknown', async () => {
      const { token, total, number } = await onlineOrder();
      provider.behave = (input) =>
        Promise.resolve({
          status: 'pending',
          providerRef: `t_${input.paymentId}`,
          redirectUrl: `https://pay.example/${input.paymentId}`,
        });
      const { body } = await pay(token).expect(201);
      // The attempt belongs to `test`: a signed LiqPay webhook cannot settle it.
      await liqpayWebhook(body.id, total).send().expect(200);
      expect((await paymentsOf(number))[0]!.state).toBe('pending');
      const stored = await db
        .select()
        .from(paymentEvents)
        .where(inArray(paymentEvents.eventKey, eventKeys.slice(-1)));
      expect(stored[0]).toMatchObject({ paymentId: null, outcome: 'ignored' });
    });

    it('answers 404 for an unknown provider and 400 where the provider rejects the payload', async () => {
      await http().post('/payments/webhooks/nope').send({}).expect(404);
      await http().post('/payments/webhooks/NOPE!').send({}).expect(400);
      await http().post('/payments/webhooks/test').send({}).expect(400);
    });
  });

  describe('payload retention', () => {
    it('clears the payload of old events and keeps the rest', async () => {
      const { paymentId, total } = await liqpayAttempt();
      await liqpayWebhook(paymentId, total, {}, 'processing')
        .send()
        .expect(200);
      await liqpayWebhook(paymentId, total).send().expect(200);
      const events = await eventsOf(paymentId);
      const older = events.find((e) => e.status === 'processing')!;
      const recent = events.find((e) => e.status === 'success')!;
      expect(older.payload).not.toEqual({});
      const days = (n: number) => new Date(Date.now() - n * 86_400_000);
      await db
        .update(paymentEvents)
        .set({ receivedAt: days(PAYMENT_EVENT_PAYLOAD_RETENTION_DAYS + 1) })
        .where(eq(paymentEvents.id, older.id));

      const retention = app.get(PaymentEventRetention);
      expect(await retention.clearPayloads(new Date())).toBeGreaterThanOrEqual(
        1,
      );
      const after = new Map((await eventsOf(paymentId)).map((e) => [e.id, e]));
      expect(after.get(older.id)).toMatchObject({
        payload: {},
        status: 'processing',
        outcome: older.outcome,
        eventKey: older.eventKey,
        paymentId,
      });
      expect(after.get(recent.id)!.payload).toEqual(recent.payload);
    });
  });

  describe('orphan attempts and reconciliation', () => {
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    let fetchStatus: ReturnType<typeof vi.spyOn>;
    let answers: Map<string, ProviderStatus>;

    beforeEach(() => {
      answers = new Map();
      // Only the attempts of this run get an answer; others stay pending.
      fetchStatus = vi
        .spyOn(liqpay, 'fetchStatus')
        .mockImplementation(({ paymentId }) =>
          Promise.resolve(answers.get(paymentId) ?? { status: 'pending' }),
        );
    });
    afterEach(() => fetchStatus.mockRestore());

    /** An open attempt that never got its redirect URL, created `minutes` ago. */
    const orphan = async (minutes: number) => {
      const order = await onlineOrder();
      const [row] = await db
        .insert(payments)
        .values({
          orderId: (await rowOf(order.number)).id,
          method: 'online_card',
          provider: 'liqpay',
          amount: BigInt(order.total),
          createdAt: ago(minutes),
        })
        .returning();
      return { ...order, paymentId: row!.id };
    };

    it('opens a new attempt after an orphan the provider does not know', async () => {
      const { token, paymentId, number } = await orphan(2);
      answers.set(paymentId, { status: 'not_found' });
      const { body } = await payWith(token, { provider: 'liqpay' }).expect(201);
      expect(body.id).not.toBe(paymentId);
      expect(body).toMatchObject({ state: 'pending' });
      expect(body.redirectUrl).toContain('liqpay.ua');
      const rows = await paymentsOf(number);
      expect(rows.map((p) => p.state).sort()).toEqual(['failed', 'pending']);
    });

    it('returns the settled payment when the orphan was paid after all', async () => {
      const { token, paymentId, total } = await orphan(2);
      answers.set(paymentId, {
        status: 'completed',
        providerRef: '777',
        amount: BigInt(total),
        currency,
      });
      const { body } = await payWith(token, { provider: 'liqpay' }).expect(201);
      expect(body).toMatchObject({ id: paymentId, state: 'completed' });
      expect(await guest(token)).toMatchObject({
        state: 'confirmed',
        paymentState: 'paid',
        paymentTotal: total,
      });
    });

    it('does not settle an orphan whose provider status has another amount', async () => {
      const { token, paymentId, total } = await orphan(2);
      answers.set(paymentId, {
        status: 'completed',
        providerRef: '778',
        amount: BigInt(total) + 1n,
        currency,
      });
      const { body } = await payWith(token, { provider: 'liqpay' }).expect(201);
      expect(body).toMatchObject({ id: paymentId, state: 'pending' });
      expect(await guest(token)).toMatchObject({ paymentTotal: '0' });
    });

    it('leaves a young orphan, a pending one and an unreachable provider alone', async () => {
      const young = await orphan(0);
      answers.set(young.paymentId, { status: 'not_found' });
      expect(
        (await payWith(young.token, { provider: 'liqpay' }).expect(201)).body
          .id,
      ).toBe(young.paymentId);
      expect(fetchStatus).not.toHaveBeenCalled();

      const stuck = await orphan(2);
      expect(
        (await payWith(stuck.token, { provider: 'liqpay' }).expect(201)).body
          .id,
      ).toBe(stuck.paymentId);

      const broken = await orphan(2);
      fetchStatus.mockRejectedValueOnce(new Error('network down'));
      expect(
        (await payWith(broken.token, { provider: 'liqpay' }).expect(201)).body
          .id,
      ).toBe(broken.paymentId);
    });

    it('settles a pending attempt from the provider status', async () => {
      const paid = await liqpayAttempt();
      const failed = await liqpayAttempt();
      const young = await liqpayAttempt();
      const unknownYet = await liqpayAttempt();
      const abandoned = await liqpayAttempt();
      const waiting = await liqpayAttempt();
      for (const [a, minutes] of [
        [paid, 11],
        [failed, 11],
        [unknownYet, 11],
        [abandoned, 31],
        [waiting, 40],
      ] as const) {
        await db
          .update(payments)
          .set({ createdAt: ago(minutes) })
          .where(eq(payments.id, a.paymentId));
      }
      answers.set(paid.paymentId, {
        status: 'completed',
        providerRef: '1',
        amount: BigInt(paid.total),
        currency,
      });
      answers.set(failed.paymentId, {
        status: 'failed',
        providerRef: null,
        reason: 'declined',
      });
      answers.set(young.paymentId, {
        status: 'completed',
        providerRef: '2',
        amount: BigInt(young.total),
        currency,
      });
      answers.set(unknownYet.paymentId, { status: 'not_found' });
      answers.set(abandoned.paymentId, { status: 'not_found' });
      answers.set(waiting.paymentId, { status: 'pending' });

      const result = await app.get(PaymentReconciliation).reconcile(new Date());
      expect(result.settled).toBeGreaterThanOrEqual(2);
      expect(result.abandoned).toBeGreaterThanOrEqual(1);

      const stateOf = async (id: string) =>
        (await db.select().from(payments).where(eq(payments.id, id)))[0]!;
      expect(await guest(paid.token)).toMatchObject({
        state: 'confirmed',
        paymentState: 'paid',
      });
      expect((await stateOf(failed.paymentId)).state).toBe('failed');
      expect((await stateOf(young.paymentId)).state).toBe('pending');
      expect((await stateOf(unknownYet.paymentId)).state).toBe('pending');
      expect(await stateOf(abandoned.paymentId)).toMatchObject({
        state: 'failed',
      });
      expect((await stateOf(waiting.paymentId)).state).toBe('pending');
      // Settling twice is harmless.
      await app.get(PaymentReconciliation).reconcile(new Date());
      expect(await guest(paid.token)).toMatchObject({ paymentState: 'paid' });
    });
  });

  describe('staff payments list', () => {
    it('shows the payments of an order within the user locations', async () => {
      const { number, token } = await onlineOrder();
      provider.behave = () =>
        Promise.resolve({
          status: 'failed',
          providerRef: 'ref-1',
          reason: 'no',
        });
      await pay(token).expect(201);
      provider.reset();
      await pay(token).expect(201);

      const { body } = await as('florist')
        .get(`/orders/${number}/payments`)
        .expect(200);
      expect(body.items).toHaveLength(2);
      expect(body.items[0]).toMatchObject({
        state: 'failed',
        provider: 'test',
        providerRef: 'ref-1',
        method: 'online_card',
      });
      expect(body.items[1]).toMatchObject({
        state: 'completed',
        provider: 'test',
      });
    });

    it('is closed to other locations, anonymous callers and unknown orders', async () => {
      const { number } = await onlineOrder(pickup, OTHER_SHOP);
      await as('florist').get(`/orders/${number}/payments`).expect(403);
      await as('owner').get(`/orders/${number}/payments`).expect(200);
      await http().get(`/orders/${number}/payments`).expect(401);
      await as('owner').get('/orders/R000000000/payments').expect(404);
      await as('owner').get('/orders/nope/payments').expect(400);
    });
  });
});

describe('Payments with PAYMENT_PROVIDERS empty (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_PROVIDER_LIST)
      .useValue([])
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('does not offer online payment and refuses to start one', async () => {
    const server = request(app.getHttpServer());
    const { body } = await server.get('/payments/methods').expect(200);
    expect(body).toEqual({ methods: ['in_store'], providers: [] });
    // The refusal comes before the cart is read, so any cart token will do.
    const res = await server
      .post('/orders')
      .set('X-Cart-Token', 'A'.repeat(43))
      .send({ contact, shipment: pickup, paymentMethod: 'online' })
      .expect(409);
    expect(res.body.message).toBe('Online payment is not available');
    await server
      .post('/orders/guest/payments')
      .set('X-Order-Token', 'A'.repeat(43))
      .expect(409);
  });
});

describe('Payments when no provider accepts the network currency (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    // A provider is configured, but only for a currency the network does not use.
    const provider = Object.assign(new FakePaymentProvider(), {
      currencies: ['XTS'],
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_PROVIDER_LIST)
      .useValue([provider])
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('does not offer online payment and refuses an online order', async () => {
    const server = request(app.getHttpServer());
    const { body } = await server.get('/payments/methods').expect(200);
    expect(body).toEqual({ methods: ['in_store'], providers: [] });
    const res = await server
      .post('/orders')
      .set('X-Cart-Token', 'A'.repeat(43))
      .send({ contact, shipment: pickup, paymentMethod: 'online' })
      .expect(409);
    expect(res.body.message).toBe('Online payment is not available');
  });
});
