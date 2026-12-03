// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AppConfigService } from '../src/config/app-config.module.js';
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
import {
  PAYMENT_PROVIDER,
  type CreatePaymentInput,
  type PaymentProvider,
  type ProviderPaymentResult,
} from '../src/payments/payment-provider.js';
import { PaymentsService } from '../src/payments/payments.service.js';
import { payments } from '../src/payments/payments.schema.js';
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

describe('Payments (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let OTHER_SHOP: string;
  let counter = 0;
  const provider = new TestProvider();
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

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_PROVIDER)
      .useValue(provider)
      .compile();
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
    expect(body).toEqual({ methods: ['online', 'in_store'] });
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

describe('Payments with PAYMENT_PROVIDER=none (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_PROVIDER)
      .useValue(null)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    // What `PAYMENT_PROVIDER=none` makes of the config.
    const config = app.get(AppConfigService);
    const get = config.get.bind(config) as (key: string) => unknown;
    vi.spyOn(config, 'get').mockImplementation(((key: string) =>
      key === 'PAYMENT_PROVIDER' ? 'none' : get(key)) as never);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('does not offer online payment and refuses to start one', async () => {
    const server = request(app.getHttpServer());
    const { body } = await server.get('/payments/methods').expect(200);
    expect(body).toEqual({ methods: ['in_store'] });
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
