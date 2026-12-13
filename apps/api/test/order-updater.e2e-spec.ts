// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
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
import { OrderUpdater } from '../src/orders/order-updater.service.js';
import {
  orderAdjustments,
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import { payments } from '../src/payments/payments.schema.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import { INVARIANTS } from '../src/seed/invariants.js';
import { stateChanges } from '../src/state-changes/state-changes.schema.js';
import { withPayment } from './payment-helpers.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** Every slug, SKU and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

const contact = { name: 'Olena Test', phone: '+380 44 000 00 00' };
const pickup = { method: 'pickup' };

describe('OrderUpdater (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let counter = 0;
  const cartTokens: string[] = [];
  const userIds: string[] = [];
  let ownerSession: string;

  const unique = () => `${TAG}-${++counter}`;
  const http = () => request(app.getHttpServer());
  const updater = () => app.get(OrderUpdater);
  const update = (orderId: string) =>
    db.transaction((tx) => updater().update(tx, orderId));

  /** A placed pickup order of one variant, `qty` pieces at `price`. */
  const placedOrder = async (price: string, qty: number) => {
    const id = unique();
    const { body: product } = await http()
      .post('/products')
      .set('Authorization', `Bearer ${ownerSession}`)
      .send({ name: `Flower ${id}`, slug: id, sku: id, price })
      .expect(201);
    await http()
      .patch(`/products/${product.id}`)
      .set('Authorization', `Bearer ${ownerSession}`)
      .send({ status: 'active' })
      .expect(200);
    const variantId = product.variants[0].id as string;
    await receiveStock(db, app.get(StockLedger), SHOP, variantId, 20);
    const { body: cart } = await http()
      .post('/cart')
      .send({ locationId: SHOP })
      .expect(201);
    cartTokens.push(cart.token);
    await http()
      .put(`/cart/items/${variantId}`)
      .set('X-Cart-Token', cart.token)
      .send({ qty })
      .expect(200);
    const { body } = await http()
      .post('/orders')
      .set('X-Cart-Token', cart.token)
      .send(withPayment({ contact, shipment: pickup }))
      .expect(201);
    const [order] = await db
      .select()
      .from(orders)
      .where(eq(orders.number, body.order.number));
    const [item] = await db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, order!.id));
    return { order: order!, item: item! };
  };

  const addAdjustment = (
    orderId: string,
    amount: bigint,
    orderItemId: string | null = null,
  ) =>
    db.insert(orderAdjustments).values({
      orderId,
      orderItemId,
      sourceType: 'manual',
      label: 'Staff adjustment',
      amount,
      requestedAmount: amount,
    });

  const reload = async (orderId: string) => {
    const [order] = await db
      .select()
      .from(orders)
      .where(eq(orders.id, orderId));
    const items = await db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId));
    const adjustments = await db
      .select()
      .from(orderAdjustments)
      .where(eq(orderAdjustments.orderId, orderId))
      .orderBy(orderAdjustments.id);
    return { order: order!, items, adjustments };
  };

  const totalsInvariantViolations = async (orderId: string) => {
    const invariant = INVARIANTS.find(
      (i) => i.name === 'order_totals_match_rows',
    )!;
    const result = await db.execute<{ order_id: string }>(
      sql`select v.order_id from (${invariant.query}) v where v.order_id = ${orderId}`,
    );
    return result.rows.length;
  };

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
        latitude: 50.45,
        longitude: 30.52,
        hours: [],
      })
    ).id;
    const owner = await app.get(UsersService).create({
      email: `e2e-updater-owner-${randomUUID()}@example.com`,
      name: 'E2E owner',
      password: randomUUID(),
      role: 'owner' satisfies StaffRole,
      locationIds: [],
    });
    userIds.push(owner.id);
    ownerSession = (await app.get(SessionStore).create(owner.id)).token;
  });

  afterAll(async () => {
    if (!app) return;
    const ours = SHOP
      ? (
          await db
            .select({ id: orders.id })
            .from(orders)
            .where(eq(orders.locationId, SHOP))
        ).map((o) => o.id)
      : [];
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
      await db.delete(stateChanges).where(inArray(stateChanges.orderId, ours));
      await db.delete(shipments).where(inArray(shipments.orderId, ours));
      await db.delete(orders).where(inArray(orders.id, ours));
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

  it('changes no number of a freshly placed order', async () => {
    const { order, item } = await placedOrder('12000', 3);
    const before = await reload(order.id);
    expect(before.order.total).toBe(36000n);

    const updated = await update(order.id);
    const after = await reload(order.id);

    expect(updated).toEqual(after.order);
    expect(after.order).toEqual(before.order);
    expect(after.items).toEqual(before.items);
    expect(after.adjustments).toEqual(before.adjustments);
    expect(after.items[0]!.id).toBe(item.id);
    expect(await totalsInvariantViolations(order.id)).toBe(0);
  });

  it('is idempotent and 404 for an unknown order', async () => {
    const { order } = await placedOrder('1000', 1);
    const first = await update(order.id);
    expect(await update(order.id)).toEqual(first);
    await expect(update(randomUUID())).rejects.toThrow('Order not found');
  });

  it('follows a manual order-level adjustment and clamps a discount', async () => {
    const { order, item } = await placedOrder('12000', 1);

    await addAdjustment(order.id, -3000n);
    await update(order.id);
    let state = await reload(order.id);
    expect(state.order).toMatchObject({
      itemTotal: 12000n,
      adjustmentTotal: -3000n,
      promoTotal: 0n,
      shipmentTotal: 0n,
      total: 9000n,
    });
    expect(state.items[0]).toMatchObject({
      adjustmentTotal: 0n,
      total: 12000n,
    });
    expect(state.adjustments[0]).toMatchObject({
      amount: -3000n,
      requestedAmount: -3000n,
    });
    expect(await totalsInvariantViolations(order.id)).toBe(0);

    // A second discount bigger than what is left is clamped at zero.
    await addAdjustment(order.id, -50000n);
    await update(order.id);
    state = await reload(order.id);
    expect(state.adjustments.map((a) => a.amount)).toEqual([-3000n, -9000n]);
    expect(state.adjustments[1]!.requestedAmount).toBe(-50000n);
    expect(state.order).toMatchObject({ adjustmentTotal: -12000n, total: 0n });

    // A charge raises the base: the clamped discount grows back.
    await addAdjustment(order.id, 4000n);
    await update(order.id);
    state = await reload(order.id);
    expect(state.adjustments.map((a) => a.amount)).toEqual([
      -3000n,
      -13000n,
      4000n,
    ]);
    expect(state.order).toMatchObject({ adjustmentTotal: -12000n, total: 0n });
    expect(await totalsInvariantViolations(order.id)).toBe(0);
    expect(item.id).toBe(state.items[0]!.id);
  });

  it('follows a line-level adjustment', async () => {
    const { order, item } = await placedOrder('5000', 2);
    await addAdjustment(order.id, -2500n, item.id);
    await update(order.id);
    const state = await reload(order.id);
    expect(state.items[0]).toMatchObject({
      amount: 10000n,
      adjustmentTotal: -2500n,
      total: 7500n,
    });
    expect(state.order).toMatchObject({
      itemTotal: 10000n,
      adjustmentTotal: -2500n,
      total: 7500n,
    });
    expect(await totalsInvariantViolations(order.id)).toBe(0);
  });

  const addPayment = (
    orderId: string,
    amount: bigint,
    state: 'pending' | 'completed' | 'failed',
  ) =>
    db.insert(payments).values({
      orderId,
      method: 'online_card',
      provider: `${TAG}-fake`,
      amount,
      state,
      settledAt: state === 'pending' ? null : new Date(),
    });

  it('recomputes payment_total from completed payments only, without doubling', async () => {
    const { order } = await placedOrder('12000', 1);
    await db.delete(payments).where(eq(payments.orderId, order.id));
    await addPayment(order.id, 5000n, 'completed');
    await addPayment(order.id, 3000n, 'completed');
    await addPayment(order.id, 7000n, 'failed');
    await addPayment(order.id, 9000n, 'pending');

    const first = await update(order.id);
    expect(first.paymentTotal).toBe(8000n);

    const second = await update(order.id);
    expect(second.paymentTotal).toBe(8000n);
    expect((await reload(order.id)).order.paymentTotal).toBe(8000n);
  });

  describe('order_adjustments checks', () => {
    const insertRaw = async (
      orderId: string,
      values: Partial<typeof orderAdjustments.$inferInsert>,
    ) => {
      try {
        await db.insert(orderAdjustments).values({
          orderId,
          sourceType: 'manual',
          label: 'Check',
          amount: 100n,
          requestedAmount: 100n,
          ...values,
        });
      } catch (error) {
        const messages: string[] = [];
        for (let e: unknown = error; e instanceof Error; e = e.cause) {
          messages.push(e.message);
        }
        throw new Error(messages.join(' | '));
      }
    };

    it('rejects a promotion adjustment with a non-negative requested amount', async () => {
      const { order } = await placedOrder('1000', 1);
      await expect(
        insertRaw(order.id, {
          sourceType: 'promotion',
          amount: 0n,
          requestedAmount: 0n,
        }),
      ).rejects.toThrow('order_adjustments_requested_sign');
    });

    it('rejects a manual adjustment with a zero requested amount', async () => {
      const { order } = await placedOrder('1000', 1);
      await expect(
        insertRaw(order.id, { amount: 0n, requestedAmount: 0n }),
      ).rejects.toThrow('order_adjustments_requested_sign');
    });

    it('rejects a charge whose amount differs from the requested one', async () => {
      const { order } = await placedOrder('1000', 1);
      await expect(
        insertRaw(order.id, { amount: 400n, requestedAmount: 500n }),
      ).rejects.toThrow('order_adjustments_requested_amount');
    });
  });
});
