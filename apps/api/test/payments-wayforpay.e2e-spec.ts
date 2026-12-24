// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
// WayForPay itself is a local fake (fake-wayforpay-server.ts).
import { randomUUID } from 'node:crypto';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like } from 'drizzle-orm';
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
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import {
  shipments,
  shippingRates,
} from '../src/fulfillment/fulfillment.schema.js';
import { users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { StockLedger } from '../src/inventory/stock-ledger.service.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';
import {
  orderAdjustments,
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import { PAYMENT_PROVIDER_LIST } from '../src/payments/payment-provider.js';
import { PaymentReconciliation } from '../src/payments/payment-reconciliation.service.js';
import {
  paymentEvents,
  payments,
  refunds,
} from '../src/payments/payments.schema.js';
import { RefundReconciliation } from '../src/payments/refund-reconciliation.service.js';
import { WayForPayProvider } from '../src/payments/wayforpay-payment.provider.js';
import {
  type FakeCallback,
  FakeWayForPayServer,
} from './fake-wayforpay-server.js';
import { payOrder } from './payment-helpers.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** Every slug, SKU and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;
const MERCHANT = 'e2e_shop';
const SECRET_KEY = `secret-${randomUUID()}`;
const PRICE = 12050;

describe('Payments through WayForPay (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let ownerId: string;
  let session: string;
  let counter = 0;
  const cartTokens: string[] = [];
  const wayforpay = new FakeWayForPayServer(MERCHANT, SECRET_KEY);
  /** Every line the app logged in this file. */
  const logged: string[] = [];

  const http = () => request(app.getHttpServer());
  const staff = {
    get: (url: string) =>
      http().get(url).set('Authorization', `Bearer ${session}`),
    post: (url: string, body: object = {}) =>
      http().post(url).set('Authorization', `Bearer ${session}`).send(body),
  };

  /** An online pickup order of one piece, waiting for its payment. */
  const onlineOrder = async () => {
    const id = `${TAG}-${++counter}`;
    const { body: product } = await staff
      .post('/products', {
        name: `Flower ${id}`,
        slug: id,
        sku: id,
        price: String(PRICE),
      })
      .expect(201);
    await http()
      .patch(`/products/${product.id}`)
      .set('Authorization', `Bearer ${session}`)
      .send({ status: 'active' })
      .expect(200);
    const variantId = product.variants[0].id as string;
    await receiveStock(db, app.get(StockLedger), SHOP, variantId, 5);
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
    const { body } = await http()
      .post('/orders')
      .set('X-Cart-Token', cart.token)
      .send({
        contact: { name: 'Olena Test', phone: '+380 44 000 00 00' },
        shipment: { method: 'pickup' },
        paymentMethod: 'online',
      })
      .expect(201);
    return {
      number: body.order.number as string,
      token: body.token as string,
    };
  };

  /** An order whose customer was sent to the WayForPay page. */
  const openPage = async () => {
    const order = await onlineOrder();
    const { body } = await payOrder(app.getHttpServer(), order.token)
      .send({ provider: 'wayforpay', locale: 'uk' })
      .expect(201);
    return {
      ...order,
      paymentId: body.id as string,
      redirectUrl: body.redirectUrl as string,
    };
  };

  /** Posted like WayForPay does it: JSON that is labelled as a form. */
  const post = ({ body, contentType }: FakeCallback) =>
    http()
      .post('/payments/webhooks/wayforpay')
      .set('Content-Type', contentType)
      .send(body);

  /** An order paid through WayForPay. */
  const paidOrder = async () => {
    const order = await openPage();
    wayforpay.move(order.paymentId, 'Approved');
    await post(wayforpay.callback(order.paymentId)).expect(200);
    return order;
  };

  const guest = async (token: string) =>
    (await http().get('/orders/guest').set('X-Order-Token', token).expect(200))
      .body;
  const paymentRow = async (id: string) =>
    (await db.select().from(payments).where(eq(payments.id, id)))[0]!;
  const eventsOf = (paymentId: string) =>
    db
      .select()
      .from(paymentEvents)
      .where(eq(paymentEvents.paymentId, paymentId));

  /** Makes a payment or refund old enough for the reconciliation. */
  const age = (
    table: typeof payments | typeof refunds,
    id: string,
    minutes: number,
  ) =>
    db
      .update(table)
      .set({ createdAt: new Date(Date.now() - minutes * 60_000) })
      .where(eq(table.id, id));

  beforeAll(async () => {
    await wayforpay.listen();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_PROVIDER_LIST)
      .useValue([
        new WayForPayProvider({
          merchantAccount: MERCHANT,
          secretKey: SECRET_KEY,
          merchantDomain: 'localhost',
          apiUrl: wayforpay.apiUrl,
          payUrl: wayforpay.payUrl,
          apiPublicUrl: 'http://localhost:3001',
        }),
      ])
      .compile();
    // Like processes/api.ts: the callback is read from the raw body.
    app = moduleRef.createNestApplication({ rawBody: true });
    await app.init();
    db = app.get(DATABASE);
    for (const level of ['log', 'warn', 'error'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation(
        (...parts: unknown[]) => {
          logged.push(parts.map(String).join(' '));
        },
      );
    }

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
    const owner = await app.get(UsersService).create({
      email: `e2e-wayforpay-${randomUUID()}@example.com`,
      name: 'E2E owner',
      password: randomUUID(),
      role: 'owner',
      locationIds: [],
    });
    ownerId = owner.id;
    session = (await app.get(SessionStore).create(owner.id)).token;
  });

  beforeEach(() => wayforpay.reset());

  afterAll(async () => {
    vi.restoreAllMocks();
    await wayforpay.close();
    if (!app) return;
    if (SHOP) {
      const ours = (
        await db
          .select({ id: orders.id })
          .from(orders)
          .where(eq(orders.locationId, SHOP))
      ).map((o) => o.id);
      if (ours.length) {
        const ourPayments = (
          await db
            .select({ id: payments.id })
            .from(payments)
            .where(inArray(payments.orderId, ours))
        ).map((p) => p.id);
        if (ourPayments.length) {
          await db
            .delete(paymentEvents)
            .where(inArray(paymentEvents.paymentId, ourPayments));
        }
        await db
          .delete(fiscalDocuments)
          .where(inArray(fiscalDocuments.orderId, ours));
        await db.delete(refunds).where(inArray(refunds.orderId, ours));
        await db.delete(payments).where(inArray(payments.orderId, ours));
        await db
          .delete(orderAdjustments)
          .where(inArray(orderAdjustments.orderId, ours));
        await db.delete(orderItems).where(inArray(orderItems.orderId, ours));
        await db
          .delete(shippingRates)
          .where(
            inArray(
              shippingRates.shipmentId,
              db
                .select({ id: shipments.id })
                .from(shipments)
                .where(inArray(shipments.orderId, ours)),
            ),
          );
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
    if (ownerId) {
      await app.get(SessionStore).revokeAll(ownerId);
      await db.delete(users).where(eq(users.id, ownerId));
    }
    if (SHOP) await db.delete(locations).where(eq(locations.id, SHOP));
    const ids = (
      await db
        .select({ id: products.id })
        .from(products)
        .where(like(products.slug, `${TAG}%`))
    ).map((p) => p.id);
    if (ids.length) {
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

  describe('paying', () => {
    it('sends the customer to the page and confirms the order on the callback', async () => {
      const order = await openPage();
      expect(order.redirectUrl).toBe(
        `${wayforpay.url}/page/${order.paymentId}`,
      );
      const { request: sent } = wayforpay.purchase(order.paymentId);
      expect(sent).toMatchObject({
        amount: '120.50',
        currency: 'UAH',
        'productName[]': `Order ${order.number}`,
        serviceUrl: 'http://localhost:3001/payments/webhooks/wayforpay',
      });
      expect(sent.returnUrl).toContain(`/uk/orders/${order.token}`);
      expect(Number(sent.orderTimeout)).toBeLessThanOrEqual(15 * 60);
      expect(await guest(order.token)).toMatchObject({
        state: 'placed',
        paymentState: 'pending',
      });

      wayforpay.move(order.paymentId, 'Approved');
      const callback = wayforpay.callback(order.paymentId);
      const { body: first } = await post(callback).expect(200);
      expect(wayforpay.accepts(first, order.paymentId)).toBe(true);
      expect(await guest(order.token)).toMatchObject({
        state: 'confirmed',
        paymentState: 'paid',
        paymentTotal: String(PRICE),
      });

      // The same callback again is accepted too, or it would come for days;
      // so is an older status that arrives late.
      const { body: again } = await post(callback).expect(200);
      expect(wayforpay.accepts(again, order.paymentId)).toBe(true);
      await post(
        wayforpay.callback(order.paymentId, {
          signed: { transactionStatus: 'InProcessing', reasonCode: 1131 },
        }),
      ).expect(200);
      expect(await paymentRow(order.paymentId)).toMatchObject({
        state: 'completed',
        providerRef: order.paymentId,
      });
      expect(await guest(order.token)).toMatchObject({
        paymentState: 'paid',
        paymentTotal: String(PRICE),
      });
      const events = await eventsOf(order.paymentId);
      expect(events.map((e) => e.outcome).sort()).toEqual([
        'completed',
        'pending',
      ]);
      expect(JSON.stringify(events)).not.toContain('fake-card-token');
    });

    it('lets the customer pay again after a decline, on our page or on theirs', async () => {
      const order = await openPage();
      wayforpay.move(order.paymentId, 'Declined', {
        reason: 'Declined To Card Issuer',
        reasonCode: 1101,
      });
      await post(wayforpay.callback(order.paymentId)).expect(200);
      expect((await paymentRow(order.paymentId)).state).toBe('failed');
      expect(await guest(order.token)).toMatchObject({
        paymentState: 'failed',
      });

      // WayForPay offers another try on its page: the money must not be lost.
      wayforpay.move(order.paymentId, 'Approved');
      await post(wayforpay.callback(order.paymentId)).expect(200);
      expect((await paymentRow(order.paymentId)).state).toBe('completed');
      expect(await guest(order.token)).toMatchObject({ paymentState: 'paid' });

      const other = await openPage();
      wayforpay.move(other.paymentId, 'Expired');
      await post(wayforpay.callback(other.paymentId)).expect(200);
      const { body } = await payOrder(app.getHttpServer(), other.token).expect(
        201,
      );
      expect(body).toMatchObject({ state: 'pending' });
      expect(body.id).not.toBe(other.paymentId);
    });

    it('answers 502 to a refused purchase or a lost answer, and a retry opens a new one', async () => {
      const order = await onlineOrder();
      wayforpay.answerNext('purchase', {
        transactionStatus: 'Declined',
        reason: 'Merchant Restriction',
        reasonCode: 1118,
      });
      await payOrder(app.getHttpServer(), order.token).expect(502);
      wayforpay.loseNext('purchase');
      await payOrder(app.getHttpServer(), order.token).expect(502);
      await payOrder(app.getHttpServer(), order.token).expect(201);
    });

    it('does not settle a payment of another amount, but accepts the callback', async () => {
      const order = await openPage();
      wayforpay.move(order.paymentId, 'Approved');
      const { body } = await post(
        wayforpay.callback(order.paymentId, { signed: { amount: 1.5 } }),
      ).expect(200);
      expect(wayforpay.accepts(body, order.paymentId)).toBe(true);
      expect((await paymentRow(order.paymentId)).state).toBe('pending');
      expect((await eventsOf(order.paymentId))[0]).toMatchObject({
        outcome: 'mismatch',
      });
    });

    it('answers 400 to a forged callback, storing nothing', async () => {
      const order = await openPage();
      const forged = [
        { transactionStatus: 'Approved', reasonCode: 1100 },
        { merchantSignature: 'f'.repeat(32) },
        { merchantSignature: undefined },
      ];
      for (const change of forged) {
        await post(
          wayforpay.callback(order.paymentId, { forged: change }),
        ).expect(400);
      }
      expect(await eventsOf(order.paymentId)).toEqual([]);
      expect((await paymentRow(order.paymentId)).state).toBe('pending');
    });
  });

  describe('reconciliation', () => {
    it('settles a lost callback and an expired page, and never fails a payment on a refused request', async () => {
      const [paid, expired, open] = [
        await openPage(),
        await openPage(),
        await openPage(),
      ];
      wayforpay.move(paid.paymentId, 'Approved');
      wayforpay.purchase(expired.paymentId).expiresAt = 0;
      for (const { paymentId } of [paid, expired, open]) {
        await age(payments, paymentId, 16);
      }
      await app.get(PaymentReconciliation).reconcile(new Date());
      expect(await guest(paid.token)).toMatchObject({
        state: 'confirmed',
        paymentState: 'paid',
      });
      expect((await paymentRow(expired.paymentId)).state).toBe('failed');
      expect((await paymentRow(open.paymentId)).state).toBe('pending');

      // A refusal looks like a decline, only without an amount.
      const provider = app.get(PAYMENT_PROVIDER_LIST)[0] as WayForPayProvider;
      wayforpay.answerNext('status', {
        orderReference: open.paymentId,
        transactionStatus: 'Declined',
        reason: 'Invalid signature',
        reasonCode: 1113,
      });
      await expect(
        provider.fetchStatus({ paymentId: open.paymentId }),
      ).rejects.toThrow(/1113/);
      expect(await provider.fetchStatus({ paymentId: randomUUID() })).toEqual({
        status: 'not_found',
      });
    });
  });

  describe('refunds', () => {
    /** A paid and cancelled order: refundable in full. */
    const cancelledOrder = async () => {
      const order = await paidOrder();
      await staff.post(`/orders/${order.number}/cancel`).expect(200);
      return order;
    };
    type Order = { number: string; paymentId: string };
    const refund = (order: Order, amount: number) =>
      staff
        .post(`/orders/${order.number}/refunds`, {
          paymentId: order.paymentId,
          amount: String(amount),
          reason: 'order_cancelled',
        })
        .set('Idempotency-Key', randomUUID());
    const refundState = async (id: string) =>
      (await db.select().from(refunds).where(eq(refunds.id, id)))[0]!.state;
    const paymentState = async (number: string) =>
      (await staff.get(`/orders/${number}`).expect(200)).body.paymentState;
    const reconcile = () => app.get(RefundReconciliation).reconcile(new Date());
    /** A refund WayForPay gave no final answer about, old enough to be checked. */
    const pendingRefund = async (order: Order, amount: number) => {
      const { body } = await refund(order, amount).expect(502);
      expect(body.code).toBe('refund_outcome_unknown');
      await age(refunds, body.refundId, 3);
      return body.refundId as string;
    };

    it('returns a part and then the rest', async () => {
      const order = await cancelledOrder();
      const { body: part } = await refund(order, 5025).expect(201);
      expect(part).toMatchObject({ state: 'completed' });
      expect(await paymentState(order.number)).toBe('partially_refunded');
      // WayForPay reports the refund: the payment stays paid.
      await post(wayforpay.callback(order.paymentId)).expect(200);
      await refund(order, PRICE - 5025).expect(201);
      expect(await paymentState(order.number)).toBe('refunded');
      expect((await paymentRow(order.paymentId)).state).toBe('completed');
      expect(wayforpay.purchase(order.paymentId).refundAmount).toBe(120.5);
    });

    it('fails a refund WayForPay refused and frees the limit', async () => {
      const order = await cancelledOrder();
      wayforpay.answerNext('refund', {
        transactionStatus: 'Declined',
        reason: 'Refund Not Allowed',
        reasonCode: 1123,
      });
      const { body } = await refund(order, PRICE).expect(201);
      expect(body).toMatchObject({ state: 'failed' });
      await refund(order, PRICE).expect(201);
      expect(await paymentState(order.number)).toBe('refunded');
    });

    it('settles refunds that waited for the merchant balance, all at once', async () => {
      const order = await cancelledOrder();
      await refund(order, 1000).expect(201);
      wayforpay.lowBalance = true;
      const first = await pendingRefund(order, 2000);
      // WayForPay takes a second one while the first still waits.
      wayforpay.purchase(order.paymentId).transactionStatus = 'Refunded';
      const second = await pendingRefund(order, 3000);
      const sent = wayforpay.calls.refund;
      await reconcile();
      expect([await refundState(first), await refundState(second)]).toEqual([
        'pending',
        'pending',
      ]);

      wayforpay.payWaitingRefunds(order.paymentId);
      await reconcile();
      expect([await refundState(first), await refundState(second)]).toEqual([
        'completed',
        'completed',
      ]);
      expect(await guest(order.token)).toMatchObject({
        paymentState: 'partially_refunded',
      });
      // Asked, never sent again.
      expect(wayforpay.calls.refund).toBe(sent);
    });

    it('leaves refunds to a person when the sum does not tell which one went', async () => {
      const order = await cancelledOrder();
      wayforpay.loseNext('refund');
      const lost = await pendingRefund(order, 2000);
      wayforpay.answerNext('refund', { reason: 'Error', reasonCode: 1129 });
      const never = await pendingRefund(order, 2000);
      await reconcile();
      expect([await refundState(lost), await refundState(never)]).toEqual([
        'pending',
        'pending',
      ]);

      // A person looked into the cabinet: then the sum is clear again.
      await staff
        .post(`/refunds/${never}/resolve`, {
          outcome: 'failed',
          note: 'Not in the cabinet',
        })
        .expect(200);
      await reconcile();
      expect(await refundState(lost)).toBe('completed');
      expect(await refundState(never)).toBe('failed');
    });
  });

  it('never logs the key, card data or a callback', () => {
    const text = logged.join('\n');
    expect(text).toContain('payment');
    for (const secret of [
      SECRET_KEY,
      '44****1902',
      'cardPan',
      'payer@example.com',
      'merchantSignature',
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});
