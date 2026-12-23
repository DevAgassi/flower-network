// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
// monobank itself is a local fake (fake-monobank-server.ts).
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
import { MonobankProvider } from '../src/payments/monobank-payment.provider.js';
import { PAYMENT_PROVIDER_LIST } from '../src/payments/payment-provider.js';
import { PaymentReconciliation } from '../src/payments/payment-reconciliation.service.js';
import {
  paymentEvents,
  payments,
  refunds,
} from '../src/payments/payments.schema.js';
import { RefundReconciliation } from '../src/payments/refund-reconciliation.service.js';
import {
  FakeMonobankServer,
  type FakeWebhook,
} from './fake-monobank-server.js';
import { payOrder } from './payment-helpers.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** Every slug, SKU and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;
const MERCHANT_TOKEN = `merchant-${randomUUID()}`;
const PRICE = 12000;

describe('Payments through monobank (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let ownerId: string;
  let session: string;
  let counter = 0;
  const cartTokens: string[] = [];
  const monobank = new FakeMonobankServer(MERCHANT_TOKEN);
  /** Every warning and error the app logged in this file. */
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

  /** An order whose customer was sent to the monobank page. */
  const openInvoice = async () => {
    const order = await onlineOrder();
    const { body } = await payOrder(app.getHttpServer(), order.token)
      .send({ provider: 'monobank', locale: 'uk' })
      .expect(201);
    const paymentId = body.id as string;
    const invoiceId = (await paymentRow(paymentId)).providerRef!;
    return {
      ...order,
      paymentId,
      invoiceId,
      redirectUrl: body.redirectUrl as string,
    };
  };

  const post = ({ body, signature }: FakeWebhook) =>
    http()
      .post('/payments/webhooks/monobank')
      .type('json')
      .set('X-Sign', signature)
      .send(body);

  /** An order paid through monobank. */
  const paidOrder = async () => {
    const order = await openInvoice();
    monobank.move(order.invoiceId, 'success');
    await post(monobank.webhook(order.invoiceId)).expect(200);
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

  /** Runs `work` as if `minutes` had passed. */
  const later = async <T>(minutes: number, work: () => Promise<T>) => {
    const real = Date.now.bind(Date);
    const clock = vi
      .spyOn(Date, 'now')
      .mockImplementation(() => real() + minutes * 60_000);
    try {
      return await work();
    } finally {
      clock.mockRestore();
    }
  };

  beforeAll(async () => {
    await monobank.listen();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_PROVIDER_LIST)
      .useValue([
        new MonobankProvider({
          token: MERCHANT_TOKEN,
          apiUrl: monobank.url,
          apiPublicUrl: 'http://localhost:3001',
          sandbox: false,
        }),
      ])
      .compile();
    // Like processes/api.ts: the signature is over the raw body.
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
      email: `e2e-monobank-${randomUUID()}@example.com`,
      name: 'E2E owner',
      password: randomUUID(),
      role: 'owner',
      locationIds: [],
    });
    ownerId = owner.id;
    session = (await app.get(SessionStore).create(owner.id)).token;
  });

  beforeEach(() => monobank.reset());

  afterAll(async () => {
    vi.restoreAllMocks();
    await monobank.close();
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
    it('sends the customer to the invoice page and confirms the order on the webhook', async () => {
      const order = await openInvoice();
      expect(order.redirectUrl).toBe(`${monobank.url}/pay/${order.invoiceId}`);
      const { request: sent } = monobank.invoice(order.invoiceId);
      expect(sent).toMatchObject({
        amount: PRICE,
        ccy: 980,
        merchantPaymInfo: {
          reference: order.paymentId,
          destination: `Order ${order.number}`,
        },
        webHookUrl: 'http://localhost:3001/payments/webhooks/monobank',
      });
      expect(sent.redirectUrl).toContain(`/uk/orders/${order.token}`);
      expect(sent.validity).toBeLessThanOrEqual(15 * 60);
      expect(await guest(order.token)).toMatchObject({
        state: 'placed',
        paymentState: 'pending',
      });

      monobank.move(order.invoiceId, 'success');
      const webhook = monobank.webhook(order.invoiceId);
      await post(webhook).expect(200, { received: true });
      expect(await guest(order.token)).toMatchObject({
        state: 'confirmed',
        paymentState: 'paid',
        paymentTotal: String(PRICE),
      });

      // The same webhook again, and an older status that arrives late.
      await post(webhook).expect(200);
      await post(
        monobank.webhook(order.invoiceId, {
          status: 'processing',
          modifiedDate: '2026-01-01T00:00:00Z',
        }),
      ).expect(200);
      expect(await paymentRow(order.paymentId)).toMatchObject({
        state: 'completed',
        providerRef: order.invoiceId,
      });
      expect(await guest(order.token)).toMatchObject({
        paymentState: 'paid',
        paymentTotal: String(PRICE),
      });
      expect(
        (await eventsOf(order.paymentId)).map((e) => e.outcome).sort(),
      ).toEqual(['completed', 'pending']);
    });

    it('lets the customer pay again after a failure', async () => {
      const order = await openInvoice();
      monobank.move(order.invoiceId, 'failure', 'Declined');
      await post(monobank.webhook(order.invoiceId)).expect(200);
      expect((await paymentRow(order.paymentId)).state).toBe('failed');
      const { body } = await payOrder(app.getHttpServer(), order.token).expect(
        201,
      );
      expect(body).toMatchObject({ state: 'pending' });
      expect(body.id).not.toBe(order.paymentId);
    });

    it('answers 502 when the invoice answer is lost, and a retry opens a new one', async () => {
      const order = await onlineOrder();
      monobank.loseNext('create');
      await payOrder(app.getHttpServer(), order.token).expect(502);
      await payOrder(app.getHttpServer(), order.token).expect(201);
    });

    it('does not settle a success with another amount', async () => {
      const order = await openInvoice();
      monobank.move(order.invoiceId, 'success');
      await post(
        monobank.webhook(order.invoiceId, { amount: PRICE - 1 }),
      ).expect(200);
      expect((await paymentRow(order.paymentId)).state).toBe('pending');
      expect((await eventsOf(order.paymentId))[0]).toMatchObject({
        outcome: 'mismatch',
      });
    });
  });

  describe('webhook signature', () => {
    it('answers 400 to a changed body and a wrong or missing signature, storing nothing', async () => {
      const order = await openInvoice();
      const real = monobank.webhook(order.invoiceId);
      const paid = monobank.webhook(order.invoiceId, { status: 'success' });
      await post({ body: paid.body, signature: real.signature }).expect(400);
      // The same JSON with other bytes is not what was signed.
      await post({
        body: JSON.stringify(JSON.parse(paid.body), null, 2),
        signature: paid.signature,
      }).expect(400);
      await http()
        .post('/payments/webhooks/monobank')
        .send(JSON.parse(paid.body))
        .expect(400);
      expect(await eventsOf(order.paymentId)).toEqual([]);
      expect((await paymentRow(order.paymentId)).state).toBe('pending');
    });

    it('accepts a new key without a restart, and asks monobank to repeat while the key is unavailable', async () => {
      const order = await openInvoice();
      // The current key is known to the app from here on.
      await post(monobank.webhook(order.invoiceId)).expect(200);
      monobank.rotateKey();
      monobank.move(order.invoiceId, 'success');
      const webhook = monobank.webhook(order.invoiceId);

      monobank.failNext('pubkey', 500);
      await later(2, () => post(webhook).expect(500));
      expect((await paymentRow(order.paymentId)).state).toBe('pending');

      const before = monobank.calls.pubkey;
      await later(4, () => post(webhook).expect(200));
      expect((await paymentRow(order.paymentId)).state).toBe('completed');
      expect(monobank.calls.pubkey).toBe(before + 1);
    });
  });

  describe('reconciliation', () => {
    it('settles a payment whose webhook was lost and closes an expired invoice', async () => {
      const [paid, expired, open] = [
        await openInvoice(),
        await openInvoice(),
        await openInvoice(),
      ];
      monobank.move(paid.invoiceId, 'success');
      monobank.invoice(expired.invoiceId).expiresAt = 0;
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
    });
  });

  describe('refunds', () => {
    /** A paid and cancelled order: refundable in full. */
    const cancelledOrder = async () => {
      const order = await paidOrder();
      await staff.post(`/orders/${order.number}/cancel`).expect(200);
      return order;
    };
    const refund = (
      order: { number: string; paymentId: string },
      amount: number,
    ) =>
      staff
        .post(`/orders/${order.number}/refunds`, {
          paymentId: order.paymentId,
          amount: String(amount),
          reason: 'order_cancelled',
        })
        .set('Idempotency-Key', randomUUID());
    const refundRow = async (id: string) =>
      (await db.select().from(refunds).where(eq(refunds.id, id)))[0]!;
    const paymentState = async (number: string) =>
      (await staff.get(`/orders/${number}`).expect(200)).body.paymentState;
    const reconcile = () => app.get(RefundReconciliation).reconcile(new Date());
    /** A refund monobank gave no final answer about, old enough to be checked. */
    const pendingRefund = async (
      order: { number: string; paymentId: string },
      amount: number,
    ) => {
      const { body } = await refund(order, amount).expect(502);
      expect(body.code).toBe('refund_outcome_unknown');
      await age(refunds, body.refundId, 3);
      return body.refundId as string;
    };

    it('returns a part and then the rest', async () => {
      const order = await cancelledOrder();
      const { body: part } = await refund(order, 5000).expect(201);
      expect(part).toMatchObject({ state: 'completed' });
      expect(await paymentState(order.number)).toBe('partially_refunded');
      // monobank reports the change of the invoice: the payment stays paid.
      await post(monobank.webhook(order.invoiceId)).expect(200);
      await refund(order, PRICE - 5000).expect(201);
      expect(await paymentState(order.number)).toBe('refunded');
      await post(monobank.webhook(order.invoiceId)).expect(200);
      expect((await paymentRow(order.paymentId)).state).toBe('completed');
      expect(monobank.invoice(order.invoiceId)).toMatchObject({
        status: 'reversed',
        cancels: [{ amount: 5000, extRef: part.id }, { amount: PRICE - 5000 }],
      });
    });

    it('settles a refund in processing when monobank is done with it', async () => {
      const order = await cancelledOrder();
      monobank.cancelOutcome = 'processing';
      const id = await pendingRefund(order, PRICE);
      await reconcile();
      expect((await refundRow(id)).state).toBe('pending');

      monobank.finishCancels(order.invoiceId, 'success');
      await reconcile();
      expect(await refundRow(id)).toMatchObject({
        state: 'completed',
        providerRef: '060189181768',
        resolvedBy: null,
      });
      expect(await paymentState(order.number)).toBe('refunded');
      // Asked once, never sent again.
      expect(monobank.invoice(order.invoiceId).cancels).toHaveLength(1);
    });

    it('frees the limit when monobank says the refund failed', async () => {
      const order = await cancelledOrder();
      monobank.cancelOutcome = 'processing';
      const id = await pendingRefund(order, PRICE);
      monobank.finishCancels(order.invoiceId, 'failure');
      await reconcile();
      expect((await refundRow(id)).state).toBe('failed');
      expect(await paymentState(order.number)).toBe('paid');
      monobank.reset();
      await refund(order, PRICE).expect(201);
    });

    it('finds a refund whose answer was lost and leaves one that never arrived to a person', async () => {
      const [lost, never] = [await cancelledOrder(), await cancelledOrder()];
      monobank.loseNext('cancel');
      const lostId = await pendingRefund(lost, PRICE);
      monobank.failNext('cancel', 500);
      const neverId = await pendingRefund(never, PRICE);
      const cancels = monobank.calls.cancel;

      await reconcile();
      expect((await refundRow(lostId)).state).toBe('completed');
      expect((await refundRow(neverId)).state).toBe('pending');
      expect(monobank.calls.cancel).toBe(cancels);
      await staff
        .post(`/refunds/${neverId}/resolve`, {
          outcome: 'failed',
          note: 'Not in the cabinet',
        })
        .expect(200);
    });

    it('does not ask about a refund that may still wait for its first answer', async () => {
      const order = await cancelledOrder();
      monobank.loseNext('cancel');
      const { body } = await refund(order, PRICE).expect(502);
      await reconcile();
      expect((await refundRow(body.refundId)).state).toBe('pending');
      await age(refunds, body.refundId, 3);
      await reconcile();
      expect((await refundRow(body.refundId)).state).toBe('completed');
    });
  });

  it('never logs the token, card data or a webhook body', () => {
    const text = logged.join('\n');
    expect(text).toContain('payment');
    expect(text).not.toContain(MERCHANT_TOKEN);
    expect(text).not.toContain('444403');
    expect(text).not.toContain('maskedPan');
  });
});
