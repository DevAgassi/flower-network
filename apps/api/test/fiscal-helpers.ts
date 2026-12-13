import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { asc, eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { cartItems, carts } from '../src/cart/cart.schema.js';
import { hashCartToken } from '../src/cart/cart.service.js';
import {
  prices,
  products,
  productVariants,
} from '../src/catalog/catalog.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { FiscalDocuments } from '../src/fiscal/fiscal-documents.service.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import {
  shipments,
  shippingRates,
} from '../src/fulfillment/fulfillment.schema.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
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
import { payments, refunds } from '../src/payments/payments.schema.js';
import { cashOperations, cashShifts } from '../src/pos/pos.schema.js';
import { payOrder } from './payment-helpers.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** An online order of the fixture (a pickup paid online, FSC-02). */
export interface OnlineOrder {
  number: string;
  token: string;
  orderId: string;
  /** The first payment attempt; null when the order was left unpaid. */
  paymentId: string | null;
  variantId: string;
  /** The order line (for returns). */
  orderItemId: string;
}

/** A counter sale line of the fixture. */
export interface SaleLine {
  variantId: string;
  qty: number;
}

/**
 * Stores, staff, products and counter requests of the fiscal e2e specs, with
 * the cleanup of everything they made. Every name starts with the run's tag.
 */
export class FiscalWorld {
  readonly tag = `e2e${randomUUID().slice(0, 8)}`;
  readonly sessions: Record<string, string> = {};
  readonly userIds: string[] = [];
  readonly locationIds: string[] = [];
  readonly cartTokens: string[] = [];
  private counter = 0;

  constructor(
    private readonly app: INestApplication<App>,
    readonly db: Database = app.get(DATABASE),
  ) {}

  http() {
    return request(this.app.getHttpServer());
  }

  as(who: string) {
    const auth = (r: request.Test) =>
      r.set('Authorization', `Bearer ${this.sessions[who]}`);
    return {
      get: (url: string) => auth(this.http().get(url)),
      post: (url: string, body: object = {}) =>
        auth(this.http().post(url)).send(body),
      patch: (url: string, body: object) =>
        auth(this.http().patch(url)).send(body),
    };
  }

  unique(): string {
    this.counter += 1;
    return `${this.tag}-${this.counter}`;
  }

  async store(suffix: string): Promise<string> {
    const location = await this.app.get(LocationsService).create({
      name: `${this.tag} ${suffix}`,
      kind: 'store',
      address: 'Test street 1',
      latitude: 50.45,
      longitude: 30.52,
      hours: [],
    });
    this.locationIds.push(location.id);
    return location.id;
  }

  async staff(
    who: string,
    role: StaffRole,
    locationIds: string[] = [],
  ): Promise<string> {
    const user = await this.app.get(UsersService).create({
      email: `e2e-fiscal-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    this.userIds.push(user.id);
    this.sessions[who] = (
      await this.app.get(SessionStore).create(user.id)
    ).token;
    return user.id;
  }

  /** An active product priced `price` with `qty` pieces at the store. */
  async variant(
    locationId: string,
    price: string,
    qty = 20,
  ): Promise<{ id: string; name: string }> {
    const id = this.unique();
    const { body } = await this.as('owner')
      .post('/products', {
        name: `Flower ${id}`,
        slug: id,
        sku: id,
        price,
      })
      .expect(201);
    await this.as('owner')
      .patch(`/products/${body.id}`, { status: 'active' })
      .expect(200);
    const variantId = body.variants[0].id as string;
    await receiveStock(
      this.db,
      this.app.get(StockLedger),
      locationId,
      variantId,
      qty,
    );
    return { id: variantId, name: `Flower ${id}` };
  }

  /** A pickup order of one piece, to be paid at the counter, ready for pickup. */
  async readyPickupOrder(locationId: string, price: string): Promise<string> {
    const variant = await this.variant(locationId, price);
    const { body: cart } = await this.http()
      .post('/cart')
      .send({ locationId })
      .expect(201);
    this.cartTokens.push(cart.token);
    await this.http()
      .put(`/cart/items/${variant.id}`)
      .set('X-Cart-Token', cart.token)
      .send({ qty: 1 })
      .expect(200);
    const { body } = await this.http()
      .post('/orders')
      .set('X-Cart-Token', cart.token)
      .send({
        contact: { name: `Buyer ${this.unique()}`, phone: '+380 50 123 45 67' },
        shipment: { method: 'pickup' },
        paymentMethod: 'in_store',
      })
      .expect(201);
    const number = body.order.number as string;
    for (const event of ['start_assembly', 'mark_ready']) {
      await this.as('owner')
        .post(`/orders/${number}/transitions`, { event })
        .expect(200);
    }
    return number;
  }

  openShift(who: string, locationId: string, openingCash = '0') {
    return this.as(who).post(`/pos/locations/${locationId}/shift`, {
      openingCash,
    });
  }

  closeShift(who: string, shiftId: string, countedCash = '0') {
    return this.as(who).post(`/pos/shifts/${shiftId}/close`, { countedCash });
  }

  cashOperation(
    who: string,
    shiftId: string,
    body: { kind: 'cash_in' | 'cash_out'; amount: string; reason?: string },
    key: string = randomUUID(),
  ) {
    return this.http()
      .post(`/pos/shifts/${shiftId}/operations`)
      .set('Authorization', `Bearer ${this.sessions[who]}`)
      .set('Idempotency-Key', key)
      .send({ reason: 'Test', ...body });
  }

  sell(
    who: string,
    locationId: string,
    lines: SaleLine[],
    expectedTotal: string,
    paymentMethod: 'pos_cash' | 'pos_card' = 'pos_cash',
    expectedCashDue: string = expectedTotal,
  ) {
    return this.http()
      .post('/pos/sales')
      .set('Authorization', `Bearer ${this.sessions[who]}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        locationId,
        lines,
        paymentMethod,
        expectedTotal,
        ...(paymentMethod === 'pos_cash' ? { expectedCashDue } : {}),
      });
  }

  /**
   * A pickup order of `qty` pieces at `price`, to be paid online: paid at
   * once through the fake provider unless `pay` is false. `email` is the
   * contact email (default: one with the run's tag; null: none).
   */
  async onlineOrder(
    locationId: string,
    options: {
      price?: string;
      qty?: number;
      email?: string | null;
      pay?: boolean;
    } = {},
  ): Promise<OnlineOrder> {
    const { price = '2000', qty = 1, pay = true } = options;
    const email =
      options.email === undefined
        ? `${this.unique()}@example.com`
        : options.email;
    const variant = await this.variant(locationId, price, qty + 5);
    const { body: cart } = await this.http()
      .post('/cart')
      .send({ locationId })
      .expect(201);
    this.cartTokens.push(cart.token);
    await this.http()
      .put(`/cart/items/${variant.id}`)
      .set('X-Cart-Token', cart.token)
      .send({ qty })
      .expect(200);
    const { body } = await this.http()
      .post('/orders')
      .set('X-Cart-Token', cart.token)
      .send({
        contact: {
          name: `Buyer ${this.unique()}`,
          phone: '+380 50 123 45 67',
          ...(email ? { email } : {}),
        },
        shipment: { method: 'pickup' },
        paymentMethod: 'online',
        locale: 'en',
      })
      .expect(201);
    const number = body.order.number as string;
    const orderItemId = body.order.items?.[0]?.id as string | undefined;
    let paymentId: string | null = null;
    if (pay) {
      const paid = await payOrder(this.app.getHttpServer(), body.token).expect(
        201,
      );
      paymentId = paid.body.id as string;
    }
    const [row] = await this.db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.number, number));
    const { body: detail } = await this.as('owner')
      .get(`/orders/${number}`)
      .expect(200);
    return {
      number,
      token: body.token as string,
      orderId: row!.id,
      paymentId,
      variantId: variant.id,
      orderItemId: orderItemId ?? (detail.items[0].id as string),
    };
  }

  /** The order's first payment attempt, from the database. */
  async paymentOf(orderId: string) {
    const [row] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .orderBy(asc(payments.id));
    return row!;
  }

  /** A refund request of `who` for the order's payment. */
  refund(
    who: string,
    number: string,
    body: {
      paymentId: string;
      amount: string;
      reason: string;
      returnId?: string;
    },
  ) {
    return this.http()
      .post(`/orders/${number}/refunds`)
      .set('Authorization', `Bearer ${this.sessions[who]}`)
      .set('Idempotency-Key', randomUUID())
      .send(body);
  }

  /** Every fiscal document of an order, in `seq` order. */
  async receiptsOf(orderId: string) {
    return this.db
      .select()
      .from(fiscalDocuments)
      .where(eq(fiscalDocuments.orderId, orderId))
      .orderBy(asc(fiscalDocuments.seq));
  }

  /** Closes the open online shift, if any, so the next receipt opens a new one. */
  async closeOnlineShift(): Promise<string | null> {
    return this.db.transaction((tx) =>
      this.app.get(FiscalDocuments).closeOnlineShift(tx, { force: true }),
    );
  }

  /** Every fiscal document of a cash shift, in `seq` order. */
  async documentsOf(shiftId: string) {
    const rows = await this.db
      .select()
      .from(fiscalDocuments)
      .where(inArray(fiscalDocuments.cashShiftId, [shiftId]));
    return rows.sort((a, b) => (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0));
  }

  /** Deletes what the specs made, children first. */
  async cleanup(): Promise<void> {
    const { db } = this;
    const locationIds = [...this.locationIds];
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
        // Online receipts of the orders (the online shifts are the network's: left).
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
      await purgeStock(db, locationIds);
    }
    if (this.cartTokens.length) {
      await db
        .delete(carts)
        .where(inArray(carts.tokenHash, this.cartTokens.map(hashCartToken)));
    }
    for (const id of this.userIds) {
      await this.app.get(SessionStore).revokeAll(id);
    }
    if (this.userIds.length) {
      await db.delete(users).where(inArray(users.id, this.userIds));
    }
    if (locationIds.length) {
      await db.delete(locations).where(inArray(locations.id, locationIds));
    }
    const ourProducts = await db
      .select({ id: products.id })
      .from(products)
      .where(like(products.slug, `${this.tag}%`));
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
  }
}
