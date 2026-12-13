// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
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
import { permissionsOf } from '../src/identity/permissions.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { StockLedger } from '../src/inventory/stock-ledger.service.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';
import {
  orderAdjustments,
  orderItemComponents,
  orderItems,
  orders,
  returnAuthorizations,
} from '../src/orders/orders.schema.js';
import { PaymentProviders } from '../src/payments/payment-providers.js';
import { payments, refunds } from '../src/payments/payments.schema.js';
import { PaymentsService } from '../src/payments/payments.service.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import { cashOperations, cashShifts } from '../src/pos/pos.schema.js';
import {
  couponCodes,
  promotionRedemptions,
  promotions,
} from '../src/pricing/pricing.schema.js';
import { stateChanges } from '../src/state-changes/state-changes.schema.js';
import { payOrder, withPayment } from './payment-helpers.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** Every slug, SKU, promotion and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

const courier = {
  method: 'courier',
  address: 'Khreshchatyk 1, apt 5, Kyiv',
  latitude: 50.46,
  longitude: 30.52,
};

interface SoldOrder {
  number: string;
  items: { id: string; variantId: string | null; qty: number }[];
}

describe('Refunds (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let OTHER_SHOP: string;
  let DRAWER: string;
  let counter = 0;
  const cartTokens: string[] = [];
  const userIds: string[] = [];
  const sessions: Record<string, string> = {};
  const userIdOf: Record<string, string> = {};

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
      email: `e2e-refunds-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    userIdOf[who] = user.id;
    sessions[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  /** An active, priced product's master variant. */
  const newVariant = async (price = '1000') => {
    const id = unique();
    const { body } = await as('owner')
      .post('/products', { name: `Flower ${id}`, slug: id, sku: id, price })
      .expect(201);
    await as('owner')
      .patch(`/products/${body.id}`, { status: 'active' })
      .expect(200);
    return { id: body.variants[0].id as string };
  };

  const stock = (variantId: string, qty: number, locationId = SHOP) =>
    receiveStock(db, app.get(StockLedger), locationId, variantId, qty, 100n);

  /** A fresh variant with `qty` pieces at the store. */
  const stocked = async (price: string, qty: number, locationId = SHOP) => {
    const v = await newVariant(price);
    await stock(v.id, qty, locationId);
    return v;
  };

  const orderOf = async (number: string): Promise<SoldOrder> => {
    const { body } = await as('owner').get(`/orders/${number}`).expect(200);
    return { number, items: body.items };
  };

  /**
   * A courier order paid online (the fake provider completes at once) and
   * moved up to `confirmed` or `in_delivery`; `coupon` is applied to the cart.
   */
  const courierOrder = async (
    lines: { variantId: string; qty: number }[],
    options: {
      upTo?: 'confirmed' | 'in_delivery';
      locationId?: string;
      coupon?: string;
    } = {},
  ): Promise<SoldOrder> => {
    const { upTo = 'in_delivery', locationId = SHOP, coupon } = options;
    const { body: cart } = await http()
      .post('/cart')
      .send({ locationId })
      .expect(201);
    cartTokens.push(cart.token);
    for (const line of lines) {
      await http()
        .put(`/cart/items/${line.variantId}`)
        .set('X-Cart-Token', cart.token)
        .send({ qty: line.qty })
        .expect(200);
    }
    if (coupon) {
      await http()
        .put('/cart/coupon')
        .set('X-Cart-Token', cart.token)
        .send({ code: coupon })
        .expect(200);
    }
    const { body } = await http()
      .post('/orders')
      .set('X-Cart-Token', cart.token)
      .send(
        withPayment({
          contact: { name: 'Olena Test', phone: '+380 44 000 00 00' },
          shipment: courier,
        }),
      )
      .expect(201);
    await payOrder(app.getHttpServer(), body.token).expect(201);
    const number = body.order.number as string;
    if (upTo === 'in_delivery') {
      for (const event of ['start_assembly', 'dispatch']) {
        await as('owner')
          .post(`/orders/${number}/transitions`, { event })
          .expect(200);
      }
    }
    return orderOf(number);
  };

  /** A pickup order paid online and completed. */
  const completedOrder = async (price = '1000'): Promise<SoldOrder> => {
    const v = await stocked(price, 1);
    const { body: cart } = await http()
      .post('/cart')
      .send({ locationId: SHOP })
      .expect(201);
    cartTokens.push(cart.token);
    await http()
      .put(`/cart/items/${v.id}`)
      .set('X-Cart-Token', cart.token)
      .send({ qty: 1 })
      .expect(200);
    const { body } = await http()
      .post('/orders')
      .set('X-Cart-Token', cart.token)
      .send(
        withPayment({
          contact: { name: 'Olena Test', phone: '+380 44 000 00 00' },
          shipment: { method: 'pickup' },
          paymentMethod: 'online',
        }),
      )
      .expect(201);
    await payOrder(app.getHttpServer(), body.token).expect(201);
    const number = body.order.number as string;
    for (const event of ['start_assembly', 'mark_ready', 'complete']) {
      await as('owner')
        .post(`/orders/${number}/transitions`, { event })
        .expect(200);
    }
    return orderOf(number);
  };

  /** A paid courier order of `qty` pieces at `price` each, still `confirmed`. */
  const paidOrder = async (qty = 1, price = '1000', locationId = SHOP) => {
    const v = await stocked(price, qty, locationId);
    return courierOrder([{ variantId: v.id, qty }], {
      upTo: 'confirmed',
      locationId,
    });
  };

  /** A paid courier order that was cancelled: refundable in full. */
  const cancelledOrder = async (qty = 1, price = '1000') => {
    const order = await paidOrder(qty, price);
    await as('owner').post(`/orders/${order.number}/cancel`).expect(200);
    return order;
  };

  /** A counter sale of one piece for `price`, paid by cash or card, at the drawer store. */
  const counterSale = async (
    price: string,
    paymentMethod: 'pos_cash' | 'pos_card',
  ): Promise<SoldOrder> => {
    const v = await stocked(price, 1, DRAWER);
    const { body } = await http()
      .post('/pos/sales')
      .set('Authorization', `Bearer ${sessions.owner}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        locationId: DRAWER,
        lines: [{ variantId: v.id, qty: 1 }],
        paymentMethod,
        expectedTotal: price,
        ...(paymentMethod === 'pos_cash' ? { expectedCashDue: price } : {}),
      })
      .expect(201);
    return orderOf(body.number);
  };

  const orderBody = async (number: string) =>
    (await as('owner').get(`/orders/${number}`).expect(200)).body;
  const orderRow = async (number: string) =>
    (await db.select().from(orders).where(eq(orders.number, number)))[0]!;
  const paymentIds = async (number: string): Promise<string[]> =>
    (
      await as('owner').get(`/orders/${number}/payments`).expect(200)
    ).body.items.map((p: { id: string }) => p.id);
  const firstPayment = async (number: string) => (await paymentIds(number))[0]!;

  const refund = (
    who: string,
    number: string,
    body: object,
    key: string | null = randomUUID(),
  ) => {
    const req = http()
      .post(`/orders/${number}/refunds`)
      .set('Authorization', `Bearer ${sessions[who]}`);
    if (key) req.set('Idempotency-Key', key);
    return req.send(body);
  };

  /** A full-amount refund request body of an order's first payment. */
  const body = async (
    number: string,
    amount: string,
    reason: string,
    extra: object = {},
  ) => ({
    paymentId: await firstPayment(number),
    amount,
    reason,
    ...extra,
  });

  const authorize = async (order: SoldOrder, line: number, qty: number) => {
    const { body: ret } = await as('owner')
      .post('/returns', {
        orderNumber: order.number,
        reason: 'quality',
        items: [
          {
            orderItemId: order.items[line]!.id,
            qty,
            decision: 'not_returned',
          },
        ],
      })
      .expect(201);
    return ret as { id: string; number: string };
  };

  /** A return of `qty` pieces of a line, authorized and received. */
  const receivedReturn = async (
    order: SoldOrder,
    line: number,
    qty: number,
  ) => {
    const ret = await authorize(order, line, qty);
    await as('owner').post(`/returns/${ret.id}/receive`).expect(200);
    return ret;
  };

  const fake = () => app.get(PaymentProviders).get('fake')!;

  const changesOf = async (orderId: string) =>
    (
      await db
        .select()
        .from(stateChanges)
        .where(eq(stateChanges.orderId, orderId))
    ).map((c) => `${c.entityType}/${c.field}/${c.nextState}/${c.event}`);

  /** The recorded transitions of the order's refunds and of its payment state, oldest first. */
  const refundHistory = async (orderId: string) => {
    const rows = await db
      .select()
      .from(stateChanges)
      .where(eq(stateChanges.orderId, orderId))
      .orderBy(stateChanges.id);
    const pick = (entity: 'refund' | 'order', field: string) =>
      rows
        .filter((c) => c.entityType === entity && c.field === field)
        .map((c) => ({
          from: c.previousState,
          to: c.nextState,
          event: c.event,
          userId: c.userId,
        }));
    return {
      refund: pick('refund', 'state'),
      payment: pick('order', 'payment_state'),
    };
  };

  const refundRows = (orderId: string) =>
    db.select().from(refunds).where(eq(refunds.orderId, orderId));

  /** A promotion with one code: 10 % off the whole order. */
  const orderDiscountCode = async () => {
    const { body: promo } = await as('owner')
      .post('/promotions', {
        name: `${unique()} promo`,
        active: true,
        rules: [],
        actions: [{ type: 'order_discount', percent: 10 }],
      })
      .expect(201);
    const code = unique().toUpperCase();
    await as('owner')
      .post(`/promotions/${promo.id}/codes`, { code })
      .expect(201);
    return code;
  };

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
    [SHOP, OTHER_SHOP, DRAWER] = (
      await Promise.all([shop('shop'), shop('other'), shop('drawer')])
    ).map((l) => l.id);

    await staff('owner', 'owner', []);
    await staff('admin', 'admin', []);
    await staff('florist', 'florist', [SHOP]);
    await staff('courier', 'courier', [SHOP]);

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
    vi.restoreAllMocks();
    const locationIds = [SHOP, OTHER_SHOP, DRAWER].filter(Boolean);
    const ourPromotions = (
      await db
        .select({ id: promotions.id })
        .from(promotions)
        .where(like(promotions.name, `${TAG}%`))
    ).map((p) => p.id);
    if (ourPromotions.length) {
      await db
        .delete(promotionRedemptions)
        .where(inArray(promotionRedemptions.promotionId, ourPromotions));
    }
    if (locationIds.length) {
      const shiftIds = (
        await db
          .select({ id: cashShifts.id })
          .from(cashShifts)
          .where(inArray(cashShifts.locationId, locationIds))
      ).map((x) => x.id);
      if (shiftIds.length) {
        await db
          .delete(fiscalDocuments)
          .where(inArray(fiscalDocuments.cashShiftId, shiftIds));
        await db
          .delete(cashOperations)
          .where(inArray(cashOperations.shiftId, shiftIds));
        await db.delete(cashShifts).where(inArray(cashShifts.id, shiftIds));
      }
      const ours = (
        await db
          .select({ id: orders.id })
          .from(orders)
          .where(inArray(orders.locationId, locationIds))
      ).map((o) => o.id);
      if (ours.length) {
        await db
          .delete(fiscalDocuments)
          .where(inArray(fiscalDocuments.orderId, ours));
        await db.delete(refunds).where(inArray(refunds.orderId, ours));
        await db
          .delete(returnAuthorizations)
          .where(inArray(returnAuthorizations.orderId, ours));
        await db
          .delete(orderAdjustments)
          .where(inArray(orderAdjustments.orderId, ours));
        const ourItems = (
          await db
            .select({ id: orderItems.id })
            .from(orderItems)
            .where(inArray(orderItems.orderId, ours))
        ).map((i) => i.id);
        if (ourItems.length) {
          await db
            .delete(orderItemComponents)
            .where(inArray(orderItemComponents.orderItemId, ourItems));
        }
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
    if (ourPromotions.length) {
      await db
        .delete(couponCodes)
        .where(inArray(couponCodes.promotionId, ourPromotions));
      await db.delete(promotions).where(inArray(promotions.id, ourPromotions));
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
        await db
          .delete(variantComponents)
          .where(inArray(variantComponents.kitVariantId, variantIds));
        await db
          .delete(variantComponents)
          .where(inArray(variantComponents.componentVariantId, variantIds));
      }
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ids));
      await db.delete(products).where(inArray(products.id, ids));
    }
    await app.close();
  });

  afterEach(() => vi.restoreAllMocks());

  describe('return refunds', () => {
    it('refunds a received return partly, then the rest', async () => {
      const v = await stocked('1000', 5);
      const order = await courierOrder([{ variantId: v.id, qty: 2 }]);
      const paymentId = await firstPayment(order.number);
      const first = await receivedReturn(order, 0, 1);
      const spy = vi.spyOn(fake(), 'refund');

      // More than the one returned piece is worth.
      const over = await refund(
        'owner',
        order.number,
        await body(order.number, '1001', 'return', { returnId: first.id }),
      ).expect(409);
      expect(over.body).toMatchObject({
        code: 'refund_limit_exceeded',
        refundable: '1000',
      });
      expect(spy).not.toHaveBeenCalled();

      const key = randomUUID();
      const { body: created } = await refund(
        'owner',
        order.number,
        { paymentId, amount: '1000', reason: 'return', returnId: first.id },
        key,
      ).expect(201);
      expect(created).toMatchObject({
        state: 'completed',
        orderNumber: order.number,
        locationId: SHOP,
        paymentId,
        paymentMethod: 'online_card',
        provider: 'fake',
        amount: '1000',
        reason: 'return',
        note: null,
        returnId: first.id,
        returnNumber: first.number,
        failureReason: null,
        resolutionNote: null,
        createdBy: { id: userIdOf.owner, name: 'E2E owner' },
        resolvedBy: null,
      });
      expect(created.number).toMatch(/^RF-\d+$/);
      expect(created.settledAt).not.toBeNull();
      expect(created.id).toBeDefined();
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]![0]).toMatchObject({
        refundId: created.id,
        paymentId,
        amount: 1000n,
      });
      expect(await orderBody(order.number)).toMatchObject({
        paymentState: 'partially_refunded',
        paymentTotal: '2000',
        refundTotal: '1000',
        state: 'in_delivery',
      });

      // Nothing more for the one return.
      const empty = await refund(
        'owner',
        order.number,
        await body(order.number, '1', 'return', { returnId: first.id }),
      ).expect(409);
      expect(empty.body).toMatchObject({
        code: 'refund_limit_exceeded',
        refundable: '0',
      });

      // The second piece comes back too (a complaint: the goods stay with the
      // customer), and the rest goes back.
      const second = await receivedReturn(order, 0, 1);
      await refund(
        'owner',
        order.number,
        await body(order.number, '1000', 'return', { returnId: second.id }),
      ).expect(201);
      expect(await orderBody(order.number)).toMatchObject({
        paymentState: 'refunded',
        paymentTotal: '2000',
        refundTotal: '2000',
      });
      const after = await refund(
        'owner',
        order.number,
        await body(order.number, '1', 'compensation', { note: 'Again' }),
      ).expect(409);
      expect(after.body.code).toBe('order_not_refundable');

      // Every change of the refund and of the order's payment is recorded.
      const orderId = (await orderRow(order.number)).id;
      const changes = await changesOf(orderId);
      expect(changes).toEqual(
        expect.arrayContaining([
          'refund/state/pending/null',
          'refund/state/completed/completed',
          'order/payment_state/partially_refunded/refund_partially',
          'order/payment_state/refunded/refund',
        ]),
      );
      expect(changes.filter((c) => c.startsWith('refund/'))).toHaveLength(4);
    });

    it('shows what is left to refund per payment and reason', async () => {
      const v = await stocked('1000', 5);
      const order = await courierOrder([{ variantId: v.id, qty: 2 }]);
      const ret = await receivedReturn(order, 0, 1);
      const paymentId = await firstPayment(order.number);
      await refund('owner', order.number, {
        paymentId,
        amount: '400',
        reason: 'return',
        returnId: ret.id,
      }).expect(201);

      const { body: view } = await as('owner')
        .get(`/orders/${order.number}/refunds`)
        .expect(200);
      expect(view.refunds).toHaveLength(1);
      expect(view.refunds[0]).toMatchObject({
        amount: '400',
        state: 'completed',
      });
      expect(view.payments).toEqual([
        {
          id: paymentId,
          method: 'online_card',
          provider: 'fake',
          state: 'completed',
          amount: '2000',
          refunded: '400',
          refundable: '1600',
          limits: {
            return: '600',
            order_cancelled: null,
            overpayment: '0',
            compensation: null,
          },
        },
      ]);
    });

    it('refuses a return that is not received, not of the order or missing', async () => {
      const v = await stocked('1000', 5);
      const order = await courierOrder([{ variantId: v.id, qty: 2 }]);
      const other = await courierOrder([{ variantId: v.id, qty: 1 }]);
      const authorized = await authorize(order, 0, 1);
      const paymentId = await firstPayment(order.number);

      const notReceived = await refund('owner', order.number, {
        paymentId,
        amount: '100',
        reason: 'return',
        returnId: authorized.id,
      }).expect(409);
      expect(notReceived.body.code).toBe('return_not_received');

      const foreign = await receivedReturn(other, 0, 1);
      await refund('owner', order.number, {
        paymentId,
        amount: '100',
        reason: 'return',
        returnId: foreign.id,
      }).expect(400);
      await refund('owner', order.number, {
        paymentId,
        amount: '100',
        reason: 'return',
        returnId: randomUUID(),
      }).expect(400);
      // The return goes with the reason "return" and with no other.
      await refund('owner', order.number, {
        paymentId,
        amount: '100',
        reason: 'return',
      }).expect(400);
      await refund('owner', order.number, {
        paymentId,
        amount: '100',
        reason: 'overpayment',
        returnId: authorized.id,
      }).expect(400);
      expect(await refundRows((await orderRow(order.number)).id)).toHaveLength(
        0,
      );
    });

    it('shares an order-level promotion over the returned goods', async () => {
      const code = await orderDiscountCode();
      const v = await stocked('1000', 5);
      // 2 x 10.00 - 10 % = 18.00
      const order = await courierOrder([{ variantId: v.id, qty: 2 }], {
        coupon: code,
      });
      expect((await orderBody(order.number)).total).toBe('1800');
      const ret = await receivedReturn(order, 0, 1);
      const paymentId = await firstPayment(order.number);

      const over = await refund('owner', order.number, {
        paymentId,
        amount: '901',
        reason: 'return',
        returnId: ret.id,
      }).expect(409);
      expect(over.body).toMatchObject({
        code: 'refund_limit_exceeded',
        refundable: '900',
      });
      await refund('owner', order.number, {
        paymentId,
        amount: '900',
        reason: 'return',
        returnId: ret.id,
      }).expect(201);
    });

    it('lets an order with a partial refund be completed', async () => {
      const v = await stocked('1000', 5);
      const order = await courierOrder([{ variantId: v.id, qty: 2 }]);
      const ret = await receivedReturn(order, 0, 1);
      await refund('owner', order.number, {
        paymentId: await firstPayment(order.number),
        amount: '1000',
        reason: 'return',
        returnId: ret.id,
      }).expect(201);
      expect((await orderBody(order.number)).paymentState).toBe(
        'partially_refunded',
      );

      const { body: done } = await as('owner')
        .post(`/orders/${order.number}/transitions`, { event: 'complete' })
        .expect(200);
      expect(done.state).toBe('completed');
    });
  });

  describe('cancelled orders and overpayments', () => {
    it('refunds a cancelled order in full; it is due until then', async () => {
      const order = await cancelledOrder();
      const due = async () =>
        (
          await as('owner')
            .get(`/orders?refundDue=true&locationId=${SHOP}&limit=200`)
            .expect(200)
        ).body.items.map((o: { number: string }) => o.number);
      expect(await due()).toContain(order.number);
      const { body: row } = await as('owner')
        .get(`/orders?refundDue=true&locationId=${SHOP}&limit=200`)
        .expect(200);
      expect(
        row.items.find((o: { number: string }) => o.number === order.number),
      ).toMatchObject({ paymentTotal: '1000', refundTotal: '0' });

      // More than was paid, then the whole amount.
      const over = await refund(
        'owner',
        order.number,
        await body(order.number, '1001', 'order_cancelled'),
      ).expect(409);
      expect(over.body).toMatchObject({
        code: 'refund_limit_exceeded',
        refundable: '1000',
      });
      await refund(
        'owner',
        order.number,
        await body(order.number, '1000', 'order_cancelled'),
      ).expect(201);

      expect(await orderBody(order.number)).toMatchObject({
        state: 'cancelled',
        paymentState: 'refunded',
        refundTotal: '1000',
      });
      expect(await due()).not.toContain(order.number);
      const filtered = (
        await as('owner')
          .get(`/orders?refundDue=false&locationId=${SHOP}&limit=200`)
          .expect(200)
      ).body.items.map((o: { number: string }) => o.number);
      expect(filtered).toContain(order.number);
    });

    it('refuses order_cancelled for an order that is not cancelled', async () => {
      const order = await paidOrder();
      const { body: refused } = await refund(
        'owner',
        order.number,
        await body(order.number, '100', 'order_cancelled'),
      ).expect(409);
      expect(refused.code).toBe('order_not_refundable');
    });

    it('refunds an overpayment up to the surplus and keeps the order paid', async () => {
      const order = await paidOrder(1, '1000');
      const orderId = (await orderRow(order.number)).id;
      // A second payment lands for the same order: 5.00 too much.
      const [late] = await db
        .insert(payments)
        .values({
          orderId,
          method: 'online_card',
          provider: 'fake',
          amount: 500n,
        })
        .returning();
      await app
        .get(PaymentsService)
        .settle(late!.id, { status: 'completed', providerRef: 'late' });
      expect(await orderBody(order.number)).toMatchObject({
        paymentState: 'paid',
        paymentTotal: '1500',
        total: '1000',
      });
      const dueBefore = (
        await as('owner')
          .get(`/orders?refundDue=true&locationId=${SHOP}&limit=200`)
          .expect(200)
      ).body.items.map((o: { number: string }) => o.number);
      expect(dueBefore).toContain(order.number);

      // The first payment has 10.00 left but only 5.00 is surplus.
      const first = await firstPayment(order.number);
      const over = await refund('owner', order.number, {
        paymentId: first,
        amount: '600',
        reason: 'overpayment',
      }).expect(409);
      expect(over.body).toMatchObject({
        code: 'refund_limit_exceeded',
        refundable: '500',
      });
      await refund('owner', order.number, {
        paymentId: late!.id,
        amount: '500',
        reason: 'overpayment',
      }).expect(201);

      expect(await orderBody(order.number)).toMatchObject({
        paymentState: 'paid',
        paymentTotal: '1500',
        refundTotal: '500',
      });
      const dueAfter = (
        await as('owner')
          .get(`/orders?refundDue=true&locationId=${SHOP}&limit=200`)
          .expect(200)
      ).body.items.map((o: { number: string }) => o.number);
      expect(dueAfter).not.toContain(order.number);
      const none = await refund('owner', order.number, {
        paymentId: first,
        amount: '1',
        reason: 'overpayment',
      }).expect(409);
      expect(none.body).toMatchObject({
        code: 'refund_limit_exceeded',
        refundable: '0',
      });
    });
  });

  describe('compensation', () => {
    it('needs a note and a completed or returned order', async () => {
      const inDelivery = await courierOrder([
        { variantId: (await stocked('1000', 1)).id, qty: 1 },
      ]);
      const early = await refund(
        'owner',
        inDelivery.number,
        await body(inDelivery.number, '100', 'compensation', { note: 'Late' }),
      ).expect(409);
      expect(early.body.code).toBe('order_not_refundable');

      const done = await completedOrder();
      await refund(
        'owner',
        done.number,
        await body(done.number, '100', 'compensation'),
      ).expect(400);
      await refund(
        'owner',
        done.number,
        await body(done.number, '100', 'compensation', { note: '   ' }),
      ).expect(400);
      const { body: created } = await refund(
        'owner',
        done.number,
        await body(done.number, '100', 'compensation', {
          note: '  Wilted flowers  ',
        }),
      ).expect(201);
      expect(created).toMatchObject({
        reason: 'compensation',
        note: 'Wilted flowers',
        state: 'completed',
        returnId: null,
        returnNumber: null,
      });
      expect(await orderBody(done.number)).toMatchObject({
        paymentState: 'partially_refunded',
        refundTotal: '100',
      });
    });
  });

  describe('idempotency and races', () => {
    it('returns the same refund for the same key and calls the provider once', async () => {
      const order = await cancelledOrder();
      const spy = vi.spyOn(fake(), 'refund');
      const key = randomUUID();
      const request = await body(order.number, '400', 'order_cancelled');

      const first = await refund('owner', order.number, request, key).expect(
        201,
      );
      const again = await refund('owner', order.number, request, key).expect(
        201,
      );
      expect(again.body.id).toBe(first.body.id);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await refundRows((await orderRow(order.number)).id)).toHaveLength(
        1,
      );
      expect((await orderBody(order.number)).refundTotal).toBe('400');
    });

    it('refuses a key that was used for another order', async () => {
      const first = await cancelledOrder();
      const second = await cancelledOrder();
      const key = randomUUID();
      await refund(
        'owner',
        first.number,
        await body(first.number, '100', 'order_cancelled'),
        key,
      ).expect(201);
      const reused = await refund(
        'owner',
        second.number,
        await body(second.number, '100', 'order_cancelled'),
        key,
      ).expect(409);
      expect(reused.body.code).toBe('idempotency_key_reused');
      expect(await refundRows((await orderRow(second.number)).id)).toHaveLength(
        0,
      );
    });

    it('needs the key header', async () => {
      const order = await cancelledOrder();
      await refund(
        'owner',
        order.number,
        await body(order.number, '100', 'order_cancelled'),
        null,
      ).expect(400);
      await refund(
        'owner',
        order.number,
        await body(order.number, '100', 'order_cancelled'),
        'not-a-uuid',
      ).expect(400);
    });

    it('lets only one of two parallel refunds through when together they exceed the limit', async () => {
      const order = await cancelledOrder();
      const request = await body(order.number, '600', 'order_cancelled');
      const results = await Promise.all([
        refund('owner', order.number, request),
        refund('owner', order.number, request),
      ]);
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        201, 409,
      ]);
      const refused = results.find((r) => r.status === 409)!;
      expect(refused.body).toMatchObject({
        code: 'refund_limit_exceeded',
        refundable: '400',
      });
      expect((await orderBody(order.number)).refundTotal).toBe('600');
    });

    it('serializes two parallel requests with one key into one refund', async () => {
      const order = await cancelledOrder();
      const request = await body(order.number, '600', 'order_cancelled');
      const key = randomUUID();
      const results = await Promise.all([
        refund('owner', order.number, request, key),
        refund('owner', order.number, request, key),
      ]);
      expect(results.map((r) => r.status)).toEqual([201, 201]);
      expect(results[0]!.body.id).toBe(results[1]!.body.id);
      expect(await refundRows((await orderRow(order.number)).id)).toHaveLength(
        1,
      );
    });
  });

  describe('the provider', () => {
    it('leaves a refund pending when the provider does not answer, until a person resolves it', async () => {
      const order = await cancelledOrder();
      vi.spyOn(fake(), 'refund').mockRejectedValueOnce(new Error('timeout'));

      const unknown = await refund(
        'owner',
        order.number,
        await body(order.number, '1000', 'order_cancelled'),
      ).expect(502);
      expect(unknown.body.code).toBe('refund_outcome_unknown');
      const refundId = unknown.body.refundId as string;
      const { body: pending } = await as('owner')
        .get(`/refunds/${refundId}`)
        .expect(200);
      expect(pending).toMatchObject({
        state: 'pending',
        settledAt: null,
        amount: '1000',
      });
      // The order did not move, and the pending refund counts against the limit.
      expect(await orderBody(order.number)).toMatchObject({
        paymentState: 'paid',
        refundTotal: '0',
      });
      const blocked = await refund(
        'owner',
        order.number,
        await body(order.number, '1', 'order_cancelled'),
      ).expect(409);
      expect(blocked.body).toMatchObject({
        code: 'refund_limit_exceeded',
        refundable: '0',
      });
      const pendingList = await as('owner')
        .get(`/refunds?state=pending&orderNumber=${order.number}`)
        .expect(200);
      expect(pendingList.body.items.map((r: { id: string }) => r.id)).toEqual([
        refundId,
      ]);

      // Only owner and admin resolve.
      await as('florist')
        .post(`/refunds/${refundId}/resolve`, {
          outcome: 'completed',
          note: 'Seen in the cabinet',
        })
        .expect(403);
      await as('owner')
        .post(`/refunds/${refundId}/resolve`, { outcome: 'completed' })
        .expect(400);
      const { body: resolved } = await as('owner')
        .post(`/refunds/${refundId}/resolve`, {
          outcome: 'completed',
          note: ' Seen in the cabinet ',
          providerRef: 'lp-77',
        })
        .expect(200);
      expect(resolved).toMatchObject({
        id: refundId,
        state: 'completed',
        resolutionNote: 'Seen in the cabinet',
        resolvedBy: { id: userIdOf.owner, name: 'E2E owner' },
      });
      expect(resolved.settledAt).not.toBeNull();
      const [row] = await db
        .select()
        .from(refunds)
        .where(eq(refunds.id, refundId));
      expect(row!.providerRef).toBe('lp-77');
      expect(await orderBody(order.number)).toMatchObject({
        paymentState: 'refunded',
        refundTotal: '1000',
      });

      // Resolving works once.
      const second = await as('owner')
        .post(`/refunds/${refundId}/resolve`, {
          outcome: 'failed',
          note: 'Changed my mind',
        })
        .expect(409);
      expect(second.body.code).toBe('refund_not_pending');

      const changes = await changesOf((await orderRow(order.number)).id);
      expect(changes).toEqual(
        expect.arrayContaining([
          'refund/state/pending/null',
          'refund/state/completed/completed',
          'order/payment_state/refunded/refund',
        ]),
      );
      const stored = await db
        .select()
        .from(stateChanges)
        .where(
          and(
            eq(stateChanges.entityId, refundId),
            eq(stateChanges.nextState, 'completed'),
          ),
        );
      expect(stored[0]!.userId).toBe(userIdOf.owner);
    });

    it('frees the limit when a pending refund is resolved as failed', async () => {
      const order = await cancelledOrder();
      vi.spyOn(fake(), 'refund').mockRejectedValueOnce(new Error('reset'));
      const unknown = await refund(
        'admin',
        order.number,
        await body(order.number, '1000', 'order_cancelled'),
      ).expect(502);
      const refundId = unknown.body.refundId as string;

      const { body: failed } = await as('admin')
        .post(`/refunds/${refundId}/resolve`, {
          outcome: 'failed',
          note: 'Not in the cabinet',
        })
        .expect(200);
      expect(failed).toMatchObject({
        state: 'failed',
        failureReason: 'Not in the cabinet',
        resolutionNote: 'Not in the cabinet',
        resolvedBy: { name: 'E2E admin' },
      });
      expect(await orderBody(order.number)).toMatchObject({
        paymentState: 'paid',
        refundTotal: '0',
      });
      await refund(
        'admin',
        order.number,
        await body(order.number, '1000', 'order_cancelled'),
      ).expect(201);
    });

    it('stores a refund the provider refused as failed, and the limit stays free', async () => {
      const order = await cancelledOrder();
      vi.spyOn(fake(), 'refund').mockResolvedValueOnce({
        status: 'failed',
        reason: 'Card closed',
      });
      const { body: failed } = await refund(
        'owner',
        order.number,
        await body(order.number, '1000', 'order_cancelled'),
      ).expect(201);
      expect(failed).toMatchObject({
        state: 'failed',
        failureReason: 'Card closed',
      });
      expect(await orderBody(order.number)).toMatchObject({
        paymentState: 'paid',
        refundTotal: '0',
      });
      await refund(
        'owner',
        order.number,
        await body(order.number, '1000', 'order_cancelled'),
      ).expect(201);
      expect((await orderBody(order.number)).paymentState).toBe('refunded');
    });

    it('records the refund and the order payment state when an online refund completes', async () => {
      const order = await cancelledOrder();
      const orderId = (await orderRow(order.number)).id;
      const { body: first } = await refund(
        'owner',
        order.number,
        await body(order.number, '400', 'order_cancelled'),
      ).expect(201);
      await refund(
        'owner',
        order.number,
        await body(order.number, '600', 'order_cancelled'),
      ).expect(201);

      const history = await refundHistory(orderId);
      expect(history.refund).toEqual([
        { from: null, to: 'pending', event: null, userId: userIdOf.owner },
        { from: 'pending', to: 'completed', event: 'completed', userId: null },
        { from: null, to: 'pending', event: null, userId: userIdOf.owner },
        { from: 'pending', to: 'completed', event: 'completed', userId: null },
      ]);
      expect(history.payment.slice(-2)).toEqual([
        {
          from: 'paid',
          to: 'partially_refunded',
          event: 'refund_partially',
          userId: null,
        },
        {
          from: 'partially_refunded',
          to: 'refunded',
          event: 'refund',
          userId: null,
        },
      ]);
      const [firstRow] = await db
        .select()
        .from(stateChanges)
        .where(
          and(
            eq(stateChanges.entityId, first.id),
            eq(stateChanges.entityType, 'refund'),
          ),
        );
      expect(firstRow!.orderId).toBe(orderId);
    });

    it('records pending then failed when the provider refuses a refund', async () => {
      const order = await cancelledOrder();
      const orderId = (await orderRow(order.number)).id;
      vi.spyOn(fake(), 'refund').mockResolvedValueOnce({
        status: 'failed',
        reason: 'Card closed',
      });
      await refund(
        'owner',
        order.number,
        await body(order.number, '1000', 'order_cancelled'),
      ).expect(201);

      const history = await refundHistory(orderId);
      expect(history.refund).toEqual([
        { from: null, to: 'pending', event: null, userId: userIdOf.owner },
        { from: 'pending', to: 'failed', event: 'failed', userId: null },
      ]);
      // The order's payment did not move: only its cancellation-time rows exist.
      expect(history.payment.map((c) => c.to)).not.toContain('refunded');
    });

    it('refuses when the provider cannot refund, storing nothing', async () => {
      const order = await cancelledOrder();
      // The fake provider without its `refund` method (an own-property copy).
      const withoutRefund = Object.fromEntries(
        Object.entries(fake()).filter(([key]) => key !== 'refund'),
      );
      vi.spyOn(app.get(PaymentProviders), 'get').mockReturnValueOnce({
        ...withoutRefund,
        name: 'fake',
        currencies: ['*'],
      } as unknown as ReturnType<PaymentProviders['get']>);
      const refused = await refund(
        'owner',
        order.number,
        await body(order.number, '100', 'order_cancelled'),
      ).expect(409);
      expect(refused.body.code).toBe('refund_unavailable');
      expect(await refundRows((await orderRow(order.number)).id)).toHaveLength(
        0,
      );
    });
  });

  describe('counter refunds', () => {
    let shiftId: string;
    let cashOrder: SoldOrder;
    let cardOrder: SoldOrder;

    const openShift = async (openingCash = '0') => {
      const { body: shift } = await as('owner')
        .post(`/pos/locations/${DRAWER}/shift`, { openingCash })
        .expect(201);
      shiftId = shift.id as string;
    };
    const summary = async () =>
      (await as('owner').get(`/pos/shifts/${shiftId}`).expect(200)).body
        .summary;
    const cashIn = (amount: string) =>
      http()
        .post(`/pos/shifts/${shiftId}/operations`)
        .set('Authorization', `Bearer ${sessions.owner}`)
        .set('Idempotency-Key', randomUUID())
        .send({ kind: 'cash_in', amount, reason: 'Float' });

    it('needs the open shift of the store', async () => {
      await openShift();
      cashOrder = await counterSale('1000', 'pos_cash');
      cardOrder = await counterSale('500', 'pos_card');
      await as('owner')
        .post(`/pos/shifts/${shiftId}/close`, { countedCash: '1000' })
        .expect(200);

      const closed = await refund(
        'owner',
        cashOrder.number,
        await body(cashOrder.number, '100', 'compensation', { note: 'Late' }),
      ).expect(409);
      expect(closed.body.code).toBe('shift_not_open');
      expect(
        await refundRows((await orderRow(cashOrder.number)).id),
      ).toHaveLength(0);
    });

    it('cannot take more cash than the drawer should hold, and lowers it', async () => {
      await openShift('0');
      const paymentId = await firstPayment(cashOrder.number);
      const request = (amount: string) => ({
        paymentId,
        amount,
        reason: 'compensation',
        note: 'Wilted',
      });

      const empty = await refund(
        'owner',
        cashOrder.number,
        request('100'),
      ).expect(409);
      expect(empty.body).toMatchObject({
        code: 'insufficient_cash',
        expectedCash: '0',
      });

      await cashIn('300').expect(201);
      const short = await refund(
        'owner',
        cashOrder.number,
        request('400'),
      ).expect(409);
      expect(short.body).toMatchObject({
        code: 'insufficient_cash',
        expectedCash: '300',
      });

      const { body: created } = await refund(
        'owner',
        cashOrder.number,
        request('300'),
      ).expect(201);
      expect(created).toMatchObject({
        state: 'completed',
        provider: 'pos',
        paymentMethod: 'pos_cash',
        amount: '300',
        locationId: DRAWER,
      });
      expect(await summary()).toMatchObject({
        cashRefunds: { count: 1, amount: '300' },
        cardRefunds: { count: 0, amount: '0' },
        expectedCash: '0',
      });
      expect(await orderBody(cashOrder.number)).toMatchObject({
        paymentState: 'partially_refunded',
        refundTotal: '300',
      });

      const { body: operations } = await as('owner')
        .get(`/pos/shifts/${shiftId}/operations`)
        .expect(200);
      expect(operations.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'refund',
            method: 'cash',
            amount: '300',
            orderNumber: cashOrder.number,
            refundId: created.id,
          }),
        ]),
      );
      const changes = await changesOf((await orderRow(cashOrder.number)).id);
      expect(changes).toContain('refund/state/completed/null');
    });

    it('lists a card refund in the summary and leaves the drawer alone; the close adds up; a repeat after the close returns it', async () => {
      const key = randomUUID();
      const request = await body(cardOrder.number, '500', 'compensation', {
        note: 'Sorry',
      });
      const { body: created } = await refund(
        'owner',
        cardOrder.number,
        request,
        key,
      ).expect(201);
      expect(created).toMatchObject({
        paymentMethod: 'pos_card',
        provider: 'pos',
      });
      expect(await summary()).toMatchObject({
        cashRefunds: { count: 1, amount: '300' },
        cardRefunds: { count: 1, amount: '500' },
        expectedCash: '0',
      });
      expect((await orderBody(cardOrder.number)).paymentState).toBe('refunded');

      const { body: closed } = await as('owner')
        .post(`/pos/shifts/${shiftId}/close`, { countedCash: '0' })
        .expect(200);
      expect(closed.summary).toMatchObject({
        expectedCash: '0',
        difference: '0',
      });

      // The shift is closed: a repeat still gets the stored refund, not
      // shift_not_open, and writes nothing.
      const { body: repeated } = await refund(
        'owner',
        cardOrder.number,
        request,
        key,
      ).expect(201);
      expect(repeated.id).toBe(created.id);
      expect(
        await refundRows((await orderRow(cardOrder.number)).id),
      ).toHaveLength(1);
    });
  });

  describe('access', () => {
    it('lets only owner and admin refund', async () => {
      expect(permissionsOf('admin')).toContain('payments:refund');
      expect(permissionsOf('florist')).not.toContain('payments:refund');
      expect(permissionsOf('courier')).not.toContain('payments:refund');
      const order = await cancelledOrder();
      const request = await body(order.number, '100', 'order_cancelled');
      for (const who of ['florist', 'courier']) {
        await refund(who, order.number, request).expect(403);
      }
      await http()
        .post(`/orders/${order.number}/refunds`)
        .set('Idempotency-Key', randomUUID())
        .send(request)
        .expect(401);
      await refund('admin', order.number, request).expect(201);
    });

    it('answers 404 for an unknown order, 400 for a payment of another order', async () => {
      const order = await cancelledOrder();
      const other = await cancelledOrder();
      await refund('owner', 'R000000000', {
        paymentId: randomUUID(),
        amount: '100',
        reason: 'order_cancelled',
      }).expect(404);
      await refund('owner', order.number, {
        paymentId: await firstPayment(other.number),
        amount: '100',
        reason: 'order_cancelled',
      }).expect(400);
      await refund('owner', order.number, {
        paymentId: randomUUID(),
        amount: '100',
        reason: 'order_cancelled',
      }).expect(400);
      await refund('owner', order.number, {
        paymentId: await firstPayment(order.number),
        amount: '0',
        reason: 'order_cancelled',
      }).expect(400);
      await refund('owner', order.number, {
        paymentId: await firstPayment(order.number),
        amount: '100',
        reason: 'nonsense',
      }).expect(400);
    });

    it('scopes reads to the stores of the user', async () => {
      const mine = await cancelledOrder();
      const theirs = await paidOrder(1, '1000', OTHER_SHOP);
      await as('owner').post(`/orders/${theirs.number}/cancel`).expect(200);
      const { body: ours } = await refund(
        'owner',
        mine.number,
        await body(mine.number, '100', 'order_cancelled'),
      ).expect(201);
      const { body: foreign } = await refund(
        'owner',
        theirs.number,
        await body(theirs.number, '100', 'order_cancelled'),
      ).expect(201);

      // The florist works at SHOP only.
      const { body: list } = await as('florist')
        .get('/refunds?limit=200')
        .expect(200);
      const ids = list.items.map((r: { id: string }) => r.id);
      expect(ids).toContain(ours.id);
      expect(ids).not.toContain(foreign.id);
      await as('florist').get(`/refunds/${ours.id}`).expect(200);
      await as('florist').get(`/refunds/${foreign.id}`).expect(403);
      await as('florist').get(`/refunds?locationId=${OTHER_SHOP}`).expect(403);
      await as('florist').get(`/orders/${theirs.number}/refunds`).expect(403);
      await as('florist').get(`/orders/${mine.number}/refunds`).expect(200);
      await as('courier').get('/refunds').expect(403);

      // The owner filters by store, order, state and return.
      const byStore = await as('owner')
        .get(`/refunds?locationId=${OTHER_SHOP}`)
        .expect(200);
      expect(byStore.body.items.map((r: { id: string }) => r.id)).toContain(
        foreign.id,
      );
      expect(
        byStore.body.items.every(
          (r: { locationId: string }) => r.locationId === OTHER_SHOP,
        ),
      ).toBe(true);
      const byOrder = await as('owner')
        .get(`/refunds?orderNumber=${mine.number}`)
        .expect(200);
      expect(byOrder.body.items.map((r: { id: string }) => r.id)).toEqual([
        ours.id,
      ]);
      const unknown = await as('owner')
        .get('/refunds?orderNumber=R000000000')
        .expect(200);
      expect(unknown.body.items).toEqual([]);
      const failedOnes = await as('owner')
        .get(`/refunds?state=failed&orderNumber=${mine.number}`)
        .expect(200);
      expect(failedOnes.body.items).toEqual([]);
      await as('owner').get('/refunds?state=nonsense').expect(400);
    });

    it('hides the due orders of a store from users who do not work there', async () => {
      const mine = await cancelledOrder();
      const theirs = await paidOrder(1, '1000', OTHER_SHOP);
      await as('owner').post(`/orders/${theirs.number}/cancel`).expect(200);
      const numbers = async (who: string, query: string) =>
        (
          await as(who).get(`/orders?refundDue=true&${query}`).expect(200)
        ).body.items.map((o: { number: string }) => o.number);

      // Not scoped by the query: the user's own stores only.
      const seen = await numbers('florist', 'limit=200');
      expect(seen).toContain(mine.number);
      expect(seen).not.toContain(theirs.number);
      await as('florist')
        .get(`/orders?refundDue=true&locationId=${OTHER_SHOP}`)
        .expect(403);
      // Owner and admin work at every store (their scope is "all").
      expect(
        await numbers('admin', `locationId=${OTHER_SHOP}&limit=200`),
      ).toContain(theirs.number);
      expect(
        await numbers('owner', `locationId=${OTHER_SHOP}&limit=200`),
      ).toContain(theirs.number);
    });

    it('pages refunds newest first', async () => {
      const order = await cancelledOrder();
      for (const amount of ['100', '200', '300']) {
        await refund(
          'owner',
          order.number,
          await body(order.number, amount, 'order_cancelled'),
        ).expect(201);
      }
      const first = await as('owner')
        .get(`/refunds?orderNumber=${order.number}&limit=2`)
        .expect(200);
      expect(first.body.items.map((r: { amount: string }) => r.amount)).toEqual(
        ['300', '200'],
      );
      expect(first.body.nextCursor).not.toBeNull();
      const second = await as('owner')
        .get(
          `/refunds?orderNumber=${order.number}&limit=2&cursor=${first.body.nextCursor}`,
        )
        .expect(200);
      expect(
        second.body.items.map((r: { amount: string }) => r.amount),
      ).toEqual(['100']);
      expect(second.body.nextCursor).toBeNull();
      await as('owner').get(`/refunds/${randomUUID()}`).expect(404);
    });
  });
});
