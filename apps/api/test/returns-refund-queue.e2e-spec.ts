// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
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
  variantComponents,
} from '../src/catalog/catalog.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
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
import {
  couponCodes,
  promotionRedemptions,
  promotions,
} from '../src/pricing/pricing.schema.js';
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
  /** The first payment of the order, `''` when it has none. */
  paymentId: string;
}

interface ReturnBody {
  id: string;
  number: string;
  state: string;
  refundValue: string;
  refunded: string;
  refundDue: string;
  refundWaivedAt: string | null;
  refundWaivedBy: { id: string; name: string } | null;
  refundWaiveNote: string | null;
}

// A case builds several paid, delivered orders: above the 5 s default when
// the whole e2e suite runs in parallel.
describe('Returns awaiting a refund (e2e)', { timeout: 20_000 }, () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let OTHER_SHOP: string;
  let QUEUE: string;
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
      email: `e2e-return-queue-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    userIdOf[who] = user.id;
    sessions[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  /** An active, priced product's master variant, with `qty` pieces at the store. */
  const stocked = async (price: string, qty: number, locationId = SHOP) => {
    const id = unique();
    const { body } = await as('owner')
      .post('/products', { name: `Flower ${id}`, slug: id, sku: id, price })
      .expect(201);
    await as('owner')
      .patch(`/products/${body.id}`, { status: 'active' })
      .expect(200);
    const variantId = body.variants[0].id as string;
    await receiveStock(
      db,
      app.get(StockLedger),
      locationId,
      variantId,
      qty,
      100n,
    );
    return { id: variantId };
  };

  const orderOf = async (number: string): Promise<SoldOrder> => {
    const { body } = await as('owner').get(`/orders/${number}`).expect(200);
    const { body: paid } = await as('owner')
      .get(`/orders/${number}/payments`)
      .expect(200);
    return {
      number,
      items: body.items,
      paymentId: (paid.items[0]?.id ?? '') as string,
    };
  };

  /**
   * A courier order paid online and moved up to `in_delivery`; `coupon` is
   * applied to the cart.
   */
  const courierOrder = async (
    lines: { variantId: string; qty: number }[],
    options: { locationId?: string; coupon?: string } = {},
  ): Promise<SoldOrder> => {
    const { locationId = SHOP, coupon } = options;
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
    for (const event of ['start_assembly', 'dispatch']) {
      await as('owner')
        .post(`/orders/${number}/transitions`, { event })
        .expect(200);
    }
    return orderOf(number);
  };

  /**
   * An order in delivery whose payment never arrived (a courier order paid on
   * delivery, as the API cannot place one yet): the money columns are reset
   * directly, as if the payment was never taken.
   */
  const unpaidOrder = async (): Promise<SoldOrder> => {
    const v = await stocked('1000', 2);
    const order = await courierOrder([{ variantId: v.id, qty: 2 }]);
    await db
      .update(orders)
      .set({ paymentState: 'pending', paymentTotal: 0n })
      .where(eq(orders.number, order.number));
    return order;
  };

  /** A paid order of one line of `qty` pieces at `price` each. */
  const paidOrder = async (qty = 2, price = '1000', locationId = SHOP) => {
    const v = await stocked(price, qty, locationId);
    return courierOrder([{ variantId: v.id, qty }], { locationId });
  };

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

  const authorize = async (order: SoldOrder, line: number, qty: number) => {
    const { body } = await as('owner')
      .post('/returns', {
        orderNumber: order.number,
        reason: 'quality',
        items: [
          {
            orderItemId: order.items[line]!.id,
            qty,
            // Pieces that are back count for "all back" (`returned` order).
            decision: 'write_off',
          },
        ],
      })
      .expect(201);
    return body as ReturnBody;
  };

  /** A return of `qty` pieces of a line, authorized and received. */
  const receivedReturn = async (
    order: SoldOrder,
    line: number,
    qty: number,
  ) => {
    const ret = await authorize(order, line, qty);
    const res = await as('owner').post(`/returns/${ret.id}/receive`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as ReturnBody;
  };

  const returnBody = async (id: string) =>
    (await as('owner').get(`/returns/${id}`).expect(200)).body as ReturnBody;

  const refund = (
    who: string,
    number: string,
    body: object,
    key: string = randomUUID(),
  ) =>
    http()
      .post(`/orders/${number}/refunds`)
      .set('Authorization', `Bearer ${sessions[who]}`)
      .set('Idempotency-Key', key)
      .send(body);

  /** A refund of a received return: the payment of the order is looked up. */
  const refundReturn = (
    who: string,
    order: SoldOrder,
    ret: { id: string },
    amount: string,
  ) =>
    refund(who, order.number, {
      paymentId: order.paymentId,
      amount,
      reason: 'return',
      returnId: ret.id,
    });

  const orderRefundView = async (number: string) =>
    (await as('owner').get(`/orders/${number}/refunds`).expect(200)).body;

  const queue = async (query = '', who = 'owner') => {
    const { body } = await as(who)
      .get(`/returns?refundDue=true&limit=100${query}`)
      .expect(200);
    return (body.items as ReturnBody[]).map((r) => r.id);
  };

  const fake = () => app.get(PaymentProviders).get('fake')!;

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
    [SHOP, OTHER_SHOP, QUEUE] = (
      await Promise.all([shop('shop'), shop('other'), shop('queue')])
    ).map((l) => l.id);

    await staff('owner', 'owner', []);
    await staff('admin', 'admin', []);
    await staff('florist', 'florist', [SHOP, QUEUE]);
    await staff('otherFlorist', 'florist', [OTHER_SHOP]);

    for (const id of [SHOP, OTHER_SHOP, QUEUE]) {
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
    const locationIds = [SHOP, OTHER_SHOP, QUEUE].filter(Boolean);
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

  it('stores the value of each received return, and the values add up to the returned value', async () => {
    const code = await orderDiscountCode();
    const a = await stocked('1000', 3);
    const b = await stocked('999', 3);
    // Order-level discount: the per-piece value is not a whole number.
    const order = await courierOrder(
      [
        { variantId: a.id, qty: 3 },
        { variantId: b.id, qty: 3 },
      ],
      { coupon: code },
    );
    const lineOf = (variantId: string) =>
      order.items.findIndex((i) => i.variantId === variantId);

    const first = await authorize(order, lineOf(a.id), 1);
    const second = await authorize(order, lineOf(b.id), 1);
    // Nothing is stored before the goods are received.
    expect(first).toMatchObject({ refundValue: '0', refundDue: '0' });
    const afterFirst = (
      await as('owner').post(`/returns/${first.id}/receive`).expect(200)
    ).body as ReturnBody;
    const afterSecond = (
      await as('owner').post(`/returns/${second.id}/receive`).expect(200)
    ).body as ReturnBody;

    expect(BigInt(afterFirst.refundValue)).toBeGreaterThan(0n);
    expect(BigInt(afterSecond.refundValue)).toBeGreaterThan(0n);
    expect(afterFirst).toMatchObject({ refunded: '0', refundWaivedAt: null });
    const sum =
      BigInt(afterFirst.refundValue) + BigInt(afterSecond.refundValue);
    const view = await orderRefundView(order.number);
    expect(view.payments[0].limits.return).toBe(sum.toString());
    expect(afterFirst.refundDue).toBe(afterFirst.refundValue);
  });

  it('refuses a refund above what is left of its own return, even when another return has value', async () => {
    const order = await paidOrder(2, '1000');
    const first = await receivedReturn(order, 0, 1);
    const second = await receivedReturn(order, 0, 1);
    expect(first.refundValue).toBe('1000');

    const over = await refundReturn('owner', order, first, '1001').expect(409);
    expect(over.body).toMatchObject({
      code: 'refund_limit_exceeded',
      refundable: '1000',
    });

    await refundReturn('owner', order, first, '1000').expect(201);
    expect(await returnBody(first.id)).toMatchObject({
      refunded: '1000',
      refundDue: '0',
    });
    // The other return is untouched and still has its whole value.
    expect(await returnBody(second.id)).toMatchObject({
      refunded: '0',
      refundDue: '1000',
    });
    const again = await refundReturn('owner', order, first, '1').expect(409);
    expect(again.body).toMatchObject({
      code: 'refund_limit_exceeded',
      refundable: '0',
    });
  });

  it('follows the refunds: up on create, down when a pending one fails, unchanged when it completes', async () => {
    const order = await paidOrder(3, '1000');
    const ret = await receivedReturn(order, 0, 3);

    // The provider refuses: the refund is stored failed, nothing stays counted.
    vi.spyOn(fake(), 'refund').mockResolvedValueOnce({
      status: 'failed',
      reason: 'Card closed',
    });
    const failed = await refundReturn('owner', order, ret, '1000').expect(201);
    expect(failed.body.state).toBe('failed');
    expect(await returnBody(ret.id)).toMatchObject({ refunded: '0' });

    // No answer: pending counts against the return.
    vi.spyOn(fake(), 'refund').mockRejectedValueOnce(new Error('timeout'));
    const unknown = await refundReturn('owner', order, ret, '1000').expect(502);
    expect(await returnBody(ret.id)).toMatchObject({
      refunded: '1000',
      refundDue: '2000',
    });
    // Resolving as completed does not change the sum.
    await as('owner')
      .post(`/refunds/${unknown.body.refundId}/resolve`, {
        outcome: 'completed',
        note: 'Seen in the cabinet',
      })
      .expect(200);
    expect(await returnBody(ret.id)).toMatchObject({ refunded: '1000' });

    // Another pending one, resolved as failed: the sum goes back down.
    vi.spyOn(fake(), 'refund').mockRejectedValueOnce(new Error('reset'));
    const second = await refundReturn('owner', order, ret, '500').expect(502);
    expect(await returnBody(ret.id)).toMatchObject({ refunded: '1500' });
    await as('owner')
      .post(`/refunds/${second.body.refundId}/resolve`, {
        outcome: 'failed',
        note: 'Not in the cabinet',
      })
      .expect(200);
    expect(await returnBody(ret.id)).toMatchObject({ refunded: '1000' });
  });

  describe('GET /returns?refundDue=true', () => {
    it('lists exactly the received, not waived returns with something due on an order that holds money', async () => {
      const due = await receivedReturn(await paidOrder(2), 0, 1);

      const authorizedOrder = await paidOrder(2);
      const authorized = await authorize(authorizedOrder, 0, 1);

      const refundedOrder = await paidOrder(2);
      const refunded = await receivedReturn(refundedOrder, 0, 1);
      await refundReturn('owner', refundedOrder, refunded, '1000').expect(201);

      const waivedOrder = await paidOrder(2);
      const waived = await receivedReturn(waivedOrder, 0, 1);
      await as('owner')
        .post(`/returns/${waived.id}/waive-refund`, { note: 'Exchanged' })
        .expect(200);

      // An order paid in full and refunded for another reason holds nothing.
      // (Compensation needs a returned or completed order: all pieces back.)
      const emptiedOrder = await paidOrder(1);
      const emptied = await receivedReturn(emptiedOrder, 0, 1);
      await refund('owner', emptiedOrder.number, {
        paymentId: emptiedOrder.paymentId,
        amount: '1000',
        reason: 'compensation',
        note: 'Goodwill',
      }).expect(201);

      // An order that was never paid (a failed cash-on-delivery): nothing to give back.
      const unpaid = await receivedReturn(await unpaidOrder(), 0, 1);

      const ids = await queue(`&locationId=${SHOP}`);
      expect(ids).toContain(due.id);
      for (const excluded of [authorized, refunded, waived, emptied, unpaid]) {
        expect(ids).not.toContain(excluded.id);
      }
      // Without the filter the same returns are all there.
      const all = await as('owner')
        .get(`/returns?limit=100&locationId=${SHOP}`)
        .expect(200);
      const allIds = all.body.items.map((r: { id: string }) => r.id);
      expect(allIds).toEqual(
        expect.arrayContaining([due.id, authorized.id, waived.id, unpaid.id]),
      );
      expect(await returnBody(unpaid.id)).toMatchObject({ refundDue: '0' });
      expect(await returnBody(due.id)).toMatchObject({ refundDue: '1000' });
    });

    it('is limited to the stores of the user', async () => {
      const ret = await receivedReturn(await paidOrder(2, '1000', QUEUE), 0, 1);

      expect(await queue('', 'florist')).toContain(ret.id);
      expect(await queue('', 'otherFlorist')).not.toContain(ret.id);
      await as('otherFlorist')
        .get(`/returns?refundDue=true&locationId=${QUEUE}`)
        .expect(403);
    });

    it('pages by cursor, newest first', async () => {
      const mine: string[] = [];
      for (let i = 0; i < 3; i++) {
        mine.push(
          (await receivedReturn(await paidOrder(2, '1000', OTHER_SHOP), 0, 1))
            .id,
        );
      }
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 10; page++) {
        const url: string =
          `/returns?refundDue=true&limit=2&locationId=${OTHER_SHOP}` +
          (cursor ? `&cursor=${cursor}` : '');
        const { body } = await as('owner').get(url).expect(200);
        expect(body.items.length).toBeLessThanOrEqual(2);
        seen.push(...body.items.map((r: { id: string }) => r.id));
        cursor = body.nextCursor;
        if (!cursor) break;
      }
      expect(seen).toEqual([...mine].reverse());
    });
  });

  describe('POST /returns/{id}/waive-refund', () => {
    it('is for owner and admin only', async () => {
      expect(permissionsOf('florist')).not.toContain('payments:refund');
      expect(permissionsOf('owner')).toContain('payments:refund');
      expect(permissionsOf('admin')).toContain('payments:refund');
      const ret = await receivedReturn(await paidOrder(2), 0, 1);

      await as('florist')
        .post(`/returns/${ret.id}/waive-refund`, { note: 'No' })
        .expect(403);
      await as('otherFlorist')
        .post(`/returns/${ret.id}/waive-refund`, { note: 'Foreign store' })
        .expect(403);
      await as('owner')
        .post(`/returns/${randomUUID()}/waive-refund`, { note: 'Nobody' })
        .expect(404);
      await http()
        .post(`/returns/${ret.id}/waive-refund`)
        .send({ note: 'No session' })
        .expect(401);
      expect(await returnBody(ret.id)).toMatchObject({ refundWaivedAt: null });
    });

    it('needs a note of 1 to 500 characters', async () => {
      const ret = await receivedReturn(await paidOrder(2), 0, 1);
      await as('owner').post(`/returns/${ret.id}/waive-refund`, {}).expect(400);
      await as('owner')
        .post(`/returns/${ret.id}/waive-refund`, { note: '   ' })
        .expect(400);
      await as('owner')
        .post(`/returns/${ret.id}/waive-refund`, { note: 'x'.repeat(501) })
        .expect(400);
    });

    it('refuses a return that is not received, or has nothing due', async () => {
      const order = await paidOrder(2);
      const authorized = await authorize(order, 0, 1);
      const notReceived = await as('admin')
        .post(`/returns/${authorized.id}/waive-refund`, { note: 'Too early' })
        .expect(409);
      expect(notReceived.body.code).toBe('return_not_received');

      const ret = await receivedReturn(order, 0, 1);
      await refundReturn('owner', order, ret, '1000').expect(201);
      const nothing = await as('admin')
        .post(`/returns/${ret.id}/waive-refund`, { note: 'Already paid' })
        .expect(409);
      expect(nothing.body.code).toBe('nothing_to_refund');

      // Value is left, but the order holds no money: nothing is due either.
      const unpaid = await receivedReturn(await unpaidOrder(), 0, 1);
      const noMoney = await as('admin')
        .post(`/returns/${unpaid.id}/waive-refund`, { note: 'Never paid' })
        .expect(409);
      expect(noMoney.body.code).toBe('nothing_to_refund');
    });

    it('closes the return, keeps the first note when repeated, and still allows a refund', async () => {
      const order = await paidOrder(2);
      const ret = await receivedReturn(order, 0, 1);
      expect(await queue(`&locationId=${SHOP}`)).toContain(ret.id);

      const { body: waived } = await as('admin')
        .post(`/returns/${ret.id}/waive-refund`, {
          note: '  Exchanged by hand ',
        })
        .expect(200);
      expect(waived).toMatchObject({
        id: ret.id,
        state: 'received',
        refundValue: '1000',
        refunded: '0',
        refundDue: '0',
        refundWaivedBy: { id: userIdOf.admin },
        refundWaiveNote: 'Exchanged by hand',
      });
      expect(waived.refundWaivedAt).not.toBeNull();
      expect(await queue(`&locationId=${SHOP}`)).not.toContain(ret.id);

      const repeated = await as('owner')
        .post(`/returns/${ret.id}/waive-refund`, { note: 'Another reason' })
        .expect(200);
      expect(repeated.body).toMatchObject({
        refundWaivedAt: waived.refundWaivedAt,
        refundWaivedBy: { id: userIdOf.admin },
        refundWaiveNote: 'Exchanged by hand',
        updatedAt: waived.updatedAt,
      });

      // The customer comes back: the refund is still allowed.
      await refundReturn('owner', order, ret, '1000').expect(201);
      expect(await returnBody(ret.id)).toMatchObject({
        refunded: '1000',
        refundDue: '0',
      });
    });
  });

  describe('GET /orders/{number}/refunds', () => {
    it('limits a return refund to the least of what is left of the payment and of the returns', async () => {
      const order = await paidOrder(2, '1000');
      const first = await receivedReturn(order, 0, 1);
      await receivedReturn(order, 0, 1);
      expect((await orderRefundView(order.number)).payments[0]).toMatchObject({
        refundable: '2000',
        limits: { return: '2000' },
      });

      await refundReturn('owner', order, first, '400').expect(201);
      expect((await orderRefundView(order.number)).payments[0]).toMatchObject({
        refundable: '1600',
        limits: { return: '1600' },
      });

      // Part of the payment goes back for another reason: it is the smaller one.
      await refund('owner', order.number, {
        paymentId: order.paymentId,
        amount: '1100',
        reason: 'compensation',
        note: 'Goodwill',
      }).expect(201);
      expect((await orderRefundView(order.number)).payments[0]).toMatchObject({
        refundable: '500',
        limits: { return: '500' },
      });
      expect(await returnBody(first.id)).toMatchObject({ refundDue: '500' });
      const [row] = await db
        .select({ state: orders.paymentState })
        .from(orders)
        .where(eq(orders.number, order.number));
      expect(row!.state).toBe('partially_refunded');
    });
  });
});
