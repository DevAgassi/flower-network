// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { Test } from '@nestjs/testing';
import { and, asc, eq, inArray, like } from 'drizzle-orm';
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
import {
  locationStocks,
  stockBatchConsumptions,
  stockReservations,
  stockBatches,
  stockMovements,
} from '../src/inventory/inventory.schema.js';
import { StockLedger } from '../src/inventory/stock-ledger.service.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';
import { ORDER_STATE_CHANGED_TOPIC } from '../src/orders/order-events.js';
import {
  orderAdjustments,
  orderItemComponents,
  orderItems,
  orders,
  returnAuthorizations,
} from '../src/orders/orders.schema.js';
import { payments } from '../src/payments/payments.schema.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import { cashOperations, cashShifts } from '../src/pos/pos.schema.js';
import { stateChanges } from '../src/state-changes/state-changes.schema.js';
import { payOrder, withPayment } from './payment-helpers.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** Every slug, SKU and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

const courier = {
  method: 'courier',
  address: 'Khreshchatyk 1, apt 5, Kyiv',
  latitude: 50.46,
  longitude: 30.52,
};

interface ReturnBody {
  id: string;
  number: string;
  state: string;
  orderNumber: string;
  locationId: string;
  reason: string;
  note: string | null;
  totalCost: string | null;
  receivedAt: string | null;
  cancelledAt: string | null;
  items: {
    id: string;
    orderItemId: string;
    kind: string;
    productName: string;
    sku: string | null;
    qty: number;
    decision: string;
    cost: string | null;
  }[];
  itemCount?: number;
}

interface SoldOrder {
  number: string;
  items: { id: string; variantId: string | null; qty: number; kind: string }[];
}

describe('Returns (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let OTHER_SHOP: string;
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
    put: (url: string, body: object) =>
      http()
        .put(url)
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
      email: `e2e-returns-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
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
    return {
      id: body.variants[0].id as string,
      productId: body.id as string,
    };
  };

  const stock = (
    variantId: string,
    qty: number,
    unitCost = 100n,
    locationId = SHOP,
  ) =>
    receiveStock(
      db,
      app.get(StockLedger),
      locationId,
      variantId,
      qty,
      unitCost,
    );

  /** Sells at the counter: a `completed` pickup order. */
  const posSale = async (
    body: {
      lines?: { variantId: string; qty: number }[];
      bouquets?: {
        name: string;
        qty: number;
        components: { variantId: string; qty: number }[];
      }[];
      expectedTotal: string;
    },
    locationId = SHOP,
  ): Promise<SoldOrder> => {
    const { body: sale } = await http()
      .post('/pos/sales')
      .set('Authorization', `Bearer ${sessions.owner}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        locationId,
        lines: [],
        paymentMethod: 'pos_cash',
        expectedCashDue: body.expectedTotal,
        ...body,
      })
      .expect(201);
    return orderOf(sale.number);
  };

  const orderOf = async (number: string): Promise<SoldOrder> => {
    const { body } = await as('owner').get(`/orders/${number}`).expect(200);
    return { number, items: body.items };
  };

  /** A courier order at SHOP, paid online and moved up to `confirmed` or `in_delivery`. */
  const courierOrder = async (
    lines: { variantId: string; qty: number }[],
    upTo: 'confirmed' | 'in_delivery' = 'in_delivery',
  ): Promise<SoldOrder> => {
    const { body: cart } = await http()
      .post('/cart')
      .send({ locationId: SHOP })
      .expect(201);
    cartTokens.push(cart.token);
    for (const line of lines) {
      await http()
        .put(`/cart/items/${line.variantId}`)
        .set('X-Cart-Token', cart.token)
        .send({ qty: line.qty })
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

  /** A pickup order at SHOP, paid online and completed. */
  const pickupOrder = async (
    lines: { variantId: string; qty: number }[],
  ): Promise<SoldOrder> => {
    const { body: cart } = await http()
      .post('/cart')
      .send({ locationId: SHOP })
      .expect(201);
    cartTokens.push(cart.token);
    for (const line of lines) {
      await http()
        .put(`/cart/items/${line.variantId}`)
        .set('X-Cart-Token', cart.token)
        .send({ qty: line.qty })
        .expect(200);
    }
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

  /** Outbox `orders.state-changed` messages sent while `fn` runs. */
  const stateMessagesDuring = async (fn: () => Promise<unknown>) => {
    const add = vi.spyOn(app.get(Outbox), 'add');
    try {
      await fn();
      return add.mock.calls
        .flatMap(([, message]) =>
          Array.isArray(message) ? message : [message],
        )
        .filter((m) => m.topic === ORDER_STATE_CHANGED_TOPIC);
    } finally {
      add.mockRestore();
    }
  };

  const changesOf = async (orderId: string) =>
    (
      await db
        .select()
        .from(stateChanges)
        .where(eq(stateChanges.orderId, orderId))
    ).map((c) => `${c.entityType}/${c.field}/${c.nextState}/${c.event}`);

  const orderRow = async (number: string) =>
    (await db.select().from(orders).where(eq(orders.number, number)))[0]!;

  const create = (who: string, body: object) => as(who).post('/returns', body);

  const authorize = async (
    order: SoldOrder,
    items: { line: number; qty: number; decision: string }[],
    options: { reason?: string; note?: string; who?: string } = {},
  ): Promise<ReturnBody> => {
    const { body } = await create(options.who ?? 'owner', {
      orderNumber: order.number,
      reason: options.reason ?? 'quality',
      ...(options.note ? { note: options.note } : {}),
      items: items.map((i) => ({
        orderItemId: order.items[i.line]!.id,
        qty: i.qty,
        decision: i.decision,
      })),
    }).expect(201);
    return body as ReturnBody;
  };

  const receive = (who: string, id: string) =>
    as(who).post(`/returns/${id}/receive`);

  const physical = async (variantId: string, locationId = SHOP) => {
    const [row] = await db
      .select({ qty: locationStocks.physicalQty })
      .from(locationStocks)
      .where(
        and(
          eq(locationStocks.variantId, variantId),
          eq(locationStocks.locationId, locationId),
        ),
      );
    return row?.qty ?? 0;
  };

  const movementsOf = (sourceId: string) =>
    db
      .select()
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.sourceType, 'return'),
          eq(stockMovements.sourceId, sourceId),
        ),
      )
      .orderBy(asc(stockMovements.id));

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
    [SHOP, OTHER_SHOP] = (await Promise.all([shop('shop'), shop('other')])).map(
      (l) => l.id,
    );

    await staff('owner', 'owner', []);
    await staff('admin', 'admin', []);
    await staff('florist', 'florist', [SHOP]);
    await staff('courier', 'courier', [SHOP]);

    for (const id of [SHOP, OTHER_SHOP]) {
      await as('owner')
        .put(`/locations/${id}/delivery-zones`, {
          zones: [{ radiusM: 5000, cost: '0' }],
        })
        .expect(200);
      // Counter sales need an open cash shift at the store.
      await as('owner')
        .post(`/pos/locations/${id}/shift`, { openingCash: '0' })
        .expect(201);
    }
  });

  afterAll(async () => {
    if (!app) return;
    const locationIds = [SHOP, OTHER_SHOP].filter(Boolean);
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
        // Items of a return go with it (cascade).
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

  describe('POST /returns', () => {
    it('authorizes a return of a completed order and records the state', async () => {
      const rose = await newVariant();
      await stock(rose.id, 5);
      const order = await posSale({
        lines: [{ variantId: rose.id, qty: 2 }],
        expectedTotal: '2000',
      });

      const body = await authorize(order, [
        { line: 0, qty: 1, decision: 'write_off' },
      ]);

      expect(body.number).toMatch(/^RA-\d+$/);
      expect(body).toMatchObject({
        state: 'authorized',
        orderNumber: order.number,
        locationId: SHOP,
        reason: 'quality',
        note: null,
        totalCost: null,
        receivedAt: null,
        cancelledAt: null,
      });
      expect(body.items).toEqual([
        expect.objectContaining({
          orderItemId: order.items[0]!.id,
          kind: 'variant',
          qty: 1,
          decision: 'write_off',
          cost: null,
        }),
      ]);
      const changes = await db
        .select()
        .from(stateChanges)
        .where(
          and(
            eq(stateChanges.entityType, 'return'),
            eq(stateChanges.entityId, body.id),
          ),
        );
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({
        field: 'state',
        previousState: null,
        nextState: 'authorized',
        event: null,
      });
      // Nothing moved yet.
      expect(await physical(rose.id)).toBe(3);
      expect(await movementsOf(body.id)).toEqual([]);
    });

    it('refuses an order that is not sold, a foreign location and bad input', async () => {
      const rose = await newVariant();
      await stock(rose.id, 5);
      const confirmed = await courierOrder(
        [{ variantId: rose.id, qty: 1 }],
        'confirmed',
      );
      const body = (line = 0) => ({
        orderNumber: confirmed.number,
        reason: 'quality',
        items: [
          {
            orderItemId: confirmed.items[line]!.id,
            qty: 1,
            decision: 'write_off',
          },
        ],
      });
      const refused = await create('owner', body()).expect(409);
      expect(refused.body.code).toBe('order_not_returnable');

      const elsewhereVariant = await newVariant();
      await stock(elsewhereVariant.id, 2, 100n, OTHER_SHOP);
      const elsewhere = await posSale(
        {
          lines: [{ variantId: elsewhereVariant.id, qty: 1 }],
          expectedTotal: '1000',
        },
        OTHER_SHOP,
      );
      const line = (n: number, extra: object = {}) => ({
        orderNumber: elsewhere.number,
        reason: 'quality',
        items: [
          {
            orderItemId: elsewhere.items[0]!.id,
            qty: n,
            decision: 'write_off',
          },
        ],
        ...extra,
      });
      await create('florist', line(1)).expect(403);
      await create('courier', line(1)).expect(403);
      await http().post('/returns').send(line(1)).expect(401);

      const mine = await posSale({
        lines: [{ variantId: rose.id, qty: 1 }],
        expectedTotal: '1000',
      });
      const good = (extra: object = {}) => ({
        orderNumber: mine.number,
        reason: 'quality',
        items: [
          { orderItemId: mine.items[0]!.id, qty: 1, decision: 'write_off' },
        ],
        ...extra,
      });
      await create('owner', good({ orderNumber: 'R000000000' })).expect(400);
      await create('owner', good({ reason: 'other' })).expect(400);
      await create('owner', good({ reason: 'other', note: '   ' })).expect(400);
      await create(
        'owner',
        good({
          items: [{ orderItemId: randomUUID(), qty: 1, decision: 'restock' }],
        }),
      ).expect(400);
      await create('owner', good({ items: [] })).expect(400);
      await create('owner', good({ reason: 'bored' })).expect(400);
      const item = good().items[0]!;
      await create('owner', good({ items: [item, item] })).expect(400);
      await create(
        'owner',
        good({ reason: 'other', note: 'The customer left it on the bus' }),
      ).expect(201);
    });

    it('refuses to restock a kit line and a custom bouquet line', async () => {
      const rose = await newVariant();
      const wrap = await newVariant();
      const kit = await newVariant('4000');
      await as('owner')
        .put(`/products/${kit.productId}/variants/${kit.id}/composition`, {
          kitType: 'made_to_order',
          components: [
            { variantId: rose.id, qty: 3 },
            { variantId: wrap.id, qty: 1 },
          ],
        })
        .expect(200);
      await stock(rose.id, 20);
      await stock(wrap.id, 20);
      const order = await posSale({
        lines: [{ variantId: kit.id, qty: 1 }],
        bouquets: [
          {
            name: 'Red wedding',
            qty: 1,
            components: [{ variantId: rose.id, qty: 2 }],
          },
        ],
        expectedTotal: '6000',
      });
      const kitLine = order.items.findIndex((i) => i.kind === 'variant');
      const bouquetLine = order.items.findIndex(
        (i) => i.kind === 'custom_bouquet',
      );
      for (const line of [kitLine, bouquetLine]) {
        const { body } = await create('owner', {
          orderNumber: order.number,
          reason: 'quality',
          items: [
            { orderItemId: order.items[line]!.id, qty: 1, decision: 'restock' },
          ],
        }).expect(400);
        expect(body).toMatchObject({
          code: 'not_restockable',
          orderItemIds: [order.items[line]!.id],
        });
      }
      // Writing the same lines off is fine.
      await authorize(order, [
        { line: kitLine, qty: 1, decision: 'write_off' },
        { line: bouquetLine, qty: 1, decision: 'write_off' },
      ]);
    });

    it('limits the pieces by the line quantity across authorized returns', async () => {
      const rose = await newVariant();
      await stock(rose.id, 5);
      const order = await posSale({
        lines: [{ variantId: rose.id, qty: 2 }],
        expectedTotal: '2000',
      });
      const a = await authorize(order, [
        { line: 0, qty: 2, decision: 'write_off' },
      ]);
      const second = {
        orderNumber: order.number,
        reason: 'quality',
        items: [
          { orderItemId: order.items[0]!.id, qty: 1, decision: 'write_off' },
        ],
      };
      const { body } = await create('owner', second).expect(409);
      expect(body).toMatchObject({
        code: 'return_qty_exceeded',
        items: [
          { orderItemId: order.items[0]!.id, requested: 1, returnable: 0 },
        ],
      });
      await as('owner').post(`/returns/${a.id}/cancel`).expect(200);
      await create('owner', second).expect(201);
    });

    it('lets two parallel returns of the whole line through only once', async () => {
      const rose = await newVariant();
      await stock(rose.id, 5);
      const order = await posSale({
        lines: [{ variantId: rose.id, qty: 2 }],
        expectedTotal: '2000',
      });
      const body = {
        orderNumber: order.number,
        reason: 'quality',
        items: [
          { orderItemId: order.items[0]!.id, qty: 2, decision: 'write_off' },
        ],
      };
      const results = await Promise.all([
        create('owner', body),
        create('florist', body),
      ]);
      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        201, 409,
      ]);
    });
  });

  describe('receive', () => {
    it('restocks at the sale average cost and the earliest batch date', async () => {
      const rose = await newVariant();
      await stock(rose.id, 3, 100n);
      await new Promise((r) => setTimeout(r, 10));
      await stock(rose.id, 3, 200n);
      const [oldest] = await db
        .select()
        .from(stockBatches)
        .where(eq(stockBatches.variantId, rose.id))
        .orderBy(asc(stockBatches.receivedAt));
      // 4 pieces: 3 at 100 and 1 at 200 = 500, so 125 each.
      const order = await posSale({
        lines: [{ variantId: rose.id, qty: 4 }],
        expectedTotal: '4000',
      });
      expect(await physical(rose.id)).toBe(2);
      const ra = await authorize(order, [
        { line: 0, qty: 2, decision: 'restock' },
      ]);

      const { body } = await receive('owner', ra.id).expect(200);

      expect(body).toMatchObject({ state: 'received', totalCost: '250' });
      expect(body.items[0]).toMatchObject({ cost: '250' });
      expect(body.receivedAt).not.toBeNull();
      expect(await physical(rose.id)).toBe(4);
      const movements = await movementsOf(ra.id);
      expect(movements).toHaveLength(1);
      expect(movements[0]).toMatchObject({ type: 'return', qty: 2 });
      const [batch] = await db
        .select()
        .from(stockBatches)
        .where(eq(stockBatches.movementId, movements[0]!.id));
      expect(batch).toMatchObject({ unitCost: 125n, qtyRemaining: 2 });
      expect(batch!.receivedAt.getTime()).toBe(oldest!.receivedAt.getTime());
      const history = await as('owner')
        .get(`/orders/${order.number}/history`)
        .expect(200);
      expect(
        history.body.items.filter(
          (c: { entityType: string }) => c.entityType === 'return',
        ),
      ).toMatchObject([
        { nextState: 'authorized', event: null },
        {
          previousState: 'authorized',
          nextState: 'received',
          event: 'receive',
        },
      ]);
    });

    it('writes a kit line off: a return and a write-off per component, stock unchanged', async () => {
      const rose = await newVariant();
      const wrap = await newVariant();
      const kit = await newVariant('4000');
      await as('owner')
        .put(`/products/${kit.productId}/variants/${kit.id}/composition`, {
          kitType: 'made_to_order',
          components: [
            { variantId: rose.id, qty: 3 },
            { variantId: wrap.id, qty: 1 },
          ],
        })
        .expect(200);
      await stock(rose.id, 10);
      await stock(wrap.id, 4);
      const order = await posSale({
        lines: [{ variantId: kit.id, qty: 2 }],
        expectedTotal: '8000',
      });
      expect(await physical(rose.id)).toBe(4);
      expect(await physical(wrap.id)).toBe(2);
      const ra = await authorize(
        order,
        [{ line: 0, qty: 1, decision: 'write_off' }],
        { reason: 'damaged' },
      );

      const { body } = await receive('owner', ra.id).expect(200);

      // One kit: 3 roses and 1 wrap at 100 each.
      expect(body).toMatchObject({ state: 'received', totalCost: '400' });
      expect(body.items[0].cost).toBe('400');
      expect(await physical(rose.id)).toBe(4);
      expect(await physical(wrap.id)).toBe(2);
      const movements = await movementsOf(ra.id);
      expect(
        movements.map((m) => [m.variantId === rose.id, m.type, m.qty]),
      ).toEqual([
        [true, 'return', 3],
        [true, 'write_off', -3],
        [false, 'return', 1],
        [false, 'write_off', -1],
      ]);
      expect(movements.every((m) => m.reason === 'damaged')).toBe(true);
      // Each write-off took exactly the batch its return created.
      for (const out of movements.filter((m) => m.type === 'write_off')) {
        const taken = await db
          .select({ createdBy: stockBatches.movementId })
          .from(stockBatchConsumptions)
          .innerJoin(
            stockBatches,
            eq(stockBatches.id, stockBatchConsumptions.batchId),
          )
          .where(eq(stockBatchConsumptions.movementId, out.id));
        const created = movements.find(
          (m) => m.type === 'return' && m.variantId === out.variantId,
        );
        expect(taken).toEqual([{ createdBy: created!.id }]);
      }
    });

    it('moves no stock for not_returned only', async () => {
      const rose = await newVariant();
      await stock(rose.id, 5);
      const order = await posSale({
        lines: [{ variantId: rose.id, qty: 2 }],
        expectedTotal: '2000',
      });
      const ra = await authorize(order, [
        { line: 0, qty: 2, decision: 'not_returned' },
      ]);

      const { body } = await receive('owner', ra.id).expect(200);

      expect(body).toMatchObject({ state: 'received', totalCost: '0' });
      expect(body.items[0].cost).toBeNull();
      expect(await movementsOf(ra.id)).toEqual([]);
      expect(await physical(rose.id)).toBe(3);
      // The goods stayed with the customer: the order is not returned.
      expect((await orderRow(order.number)).state).toBe('completed');
    });

    it('returns a courier order when every piece is back, and not before', async () => {
      const rose = await newVariant();
      const tulip = await newVariant();
      await stock(rose.id, 10);
      await stock(tulip.id, 10);
      const add = vi.spyOn(app.get(Outbox), 'add');
      try {
        const order = await courierOrder([
          { variantId: rose.id, qty: 2 },
          { variantId: tulip.id, qty: 1 },
        ]);
        expect((await orderRow(order.number)).state).toBe('in_delivery');
        const roseLine = order.items.findIndex((i) => i.variantId === rose.id);
        const tulipLine = order.items.findIndex(
          (i) => i.variantId === tulip.id,
        );

        const partial = await authorize(
          order,
          [{ line: roseLine, qty: 2, decision: 'write_off' }],
          { reason: 'delivery_failed' },
        );
        await receive('owner', partial.id).expect(200);
        expect((await orderRow(order.number)).state).toBe('in_delivery');

        const rest = await authorize(
          order,
          [
            { line: tulipLine, qty: 1, decision: 'restock' },
            // not_returned does not count as back: order stays as it is.
          ],
          { reason: 'delivery_failed' },
        );
        add.mockClear();
        await receive('owner', rest.id).expect(200);

        const row = await orderRow(order.number);
        expect(row.state).toBe('returned');
        expect(row.shipmentState).toBe('returned');
        const sent = add.mock.calls
          .flatMap(([, message]) =>
            Array.isArray(message) ? message : [message],
          )
          .filter((m) => m.topic === ORDER_STATE_CHANGED_TOPIC);
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({
          key: row.id,
          payload: {
            number: order.number,
            event: 'return',
            previousState: 'in_delivery',
            state: 'returned',
          },
        });
        const { body: history } = await as('owner')
          .get(`/orders/${order.number}/history`)
          .expect(200);
        const seen = history.items.map(
          (c: { entityType: string; field: string; nextState: string }) =>
            `${c.entityType}/${c.field}/${c.nextState}`,
        );
        expect(seen).toEqual(
          expect.arrayContaining([
            'return/state/authorized',
            'return/state/received',
            'order/state/returned',
            'shipment/state/returned',
          ]),
        );
        // Nothing more can be returned, and the order is closed for returns.
        await create('owner', {
          orderNumber: order.number,
          reason: 'quality',
          items: [
            {
              orderItemId: order.items[roseLine]!.id,
              qty: 1,
              decision: 'write_off',
            },
          ],
        }).expect(409);
      } finally {
        add.mockRestore();
      }
    });

    it('returns a completed pickup order and its delivered shipment when every line is back', async () => {
      const rose = await newVariant();
      const tulip = await newVariant();
      await stock(rose.id, 5);
      await stock(tulip.id, 5);
      const order = await pickupOrder([
        { variantId: rose.id, qty: 2 },
        { variantId: tulip.id, qty: 1 },
      ]);
      const before = await orderRow(order.number);
      expect(before.state).toBe('completed');
      expect(before.shipmentState).toBe('delivered');
      const roseLine = order.items.findIndex((i) => i.variantId === rose.id);
      const tulipLine = order.items.findIndex((i) => i.variantId === tulip.id);
      const ra = await authorize(order, [
        { line: roseLine, qty: 2, decision: 'write_off' },
        { line: tulipLine, qty: 1, decision: 'restock' },
      ]);

      const sent = await stateMessagesDuring(async () => {
        await receive('owner', ra.id).expect(200);
      });

      const row = await orderRow(order.number);
      expect(row.state).toBe('returned');
      expect(row.shipmentState).toBe('returned');
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        key: row.id,
        payload: {
          number: order.number,
          event: 'return',
          previousState: 'completed',
          state: 'returned',
        },
      });
      const seen = await changesOf(row.id);
      expect(seen).toEqual(
        expect.arrayContaining([
          'return/state/received/receive',
          'order/state/returned/return',
          'shipment/state/returned/return',
        ]),
      );
    });

    it('returns a counter sale and its shipment without an order state message', async () => {
      const rose = await newVariant();
      await stock(rose.id, 5);
      const order = await posSale({
        lines: [{ variantId: rose.id, qty: 2 }],
        expectedTotal: '2000',
      });
      const before = await orderRow(order.number);
      expect(before.channel).toBe('pos');
      expect(before.state).toBe('completed');
      expect(before.shipmentState).toBe('delivered');
      const ra = await authorize(order, [
        { line: 0, qty: 2, decision: 'restock' },
      ]);

      const sent = await stateMessagesDuring(async () => {
        await receive('owner', ra.id).expect(200);
      });

      const row = await orderRow(order.number);
      expect(row.state).toBe('returned');
      expect(row.shipmentState).toBe('returned');
      expect(sent).toEqual([]);
      expect(await changesOf(row.id)).toEqual(
        expect.arrayContaining([
          'order/state/returned/return',
          'shipment/state/returned/return',
        ]),
      );
    });

    it('refuses a write-off for a line without a sale record, but accepts not_returned', async () => {
      const rose = await newVariant();
      const tulip = await newVariant();
      await stock(rose.id, 5);
      await stock(tulip.id, 5);
      const order = await posSale({
        lines: [
          { variantId: rose.id, qty: 2 },
          { variantId: tulip.id, qty: 1 },
        ],
        expectedTotal: '3000',
      });
      const roseLine = order.items.findIndex((i) => i.variantId === rose.id);
      const tulipLine = order.items.findIndex((i) => i.variantId === tulip.id);
      const orderId = (await orderRow(order.number)).id;
      const lineId = order.items[roseLine]!.id;
      // Simulate broken data: the sale of this line left no consumed record.
      const broken = await db
        .update(stockReservations)
        .set({ state: 'released' })
        .where(
          and(
            eq(stockReservations.sourceType, 'order'),
            eq(stockReservations.sourceId, orderId),
            eq(stockReservations.sourceLineId, lineId),
            eq(stockReservations.state, 'consumed'),
          ),
        )
        .returning({ id: stockReservations.id });
      expect(broken.length).toBeGreaterThan(0);
      try {
        const { body } = await create('owner', {
          orderNumber: order.number,
          reason: 'quality',
          items: [{ orderItemId: lineId, qty: 1, decision: 'write_off' }],
        }).expect(409);
        expect(body).toMatchObject({
          code: 'no_sale_record',
          orderItemIds: [lineId],
        });

        const accepted = await authorize(order, [
          { line: roseLine, qty: 1, decision: 'not_returned' },
        ]);
        expect(accepted.state).toBe('authorized');
        // A line with an intact record is not affected.
        await authorize(order, [
          { line: tulipLine, qty: 1, decision: 'write_off' },
        ]);
      } finally {
        await db
          .update(stockReservations)
          .set({ state: 'consumed' })
          .where(
            inArray(
              stockReservations.id,
              broken.map((r) => r.id),
            ),
          );
      }
    });

    it('counts not_returned as not back: the order stays completed', async () => {
      const rose = await newVariant();
      await stock(rose.id, 5);
      const order = await posSale({
        lines: [{ variantId: rose.id, qty: 2 }],
        expectedTotal: '2000',
      });
      const ra = await authorize(order, [
        { line: 0, qty: 1, decision: 'not_returned' },
        { line: 0, qty: 1, decision: 'write_off' },
      ]);
      await receive('owner', ra.id).expect(200);
      expect((await orderRow(order.number)).state).toBe('completed');
      // Both pieces of the line are taken by the first return.
      await create('owner', {
        orderNumber: order.number,
        reason: 'quality',
        items: [
          { orderItemId: order.items[0]!.id, qty: 1, decision: 'restock' },
        ],
      }).expect(409);
    });

    it('is idempotent, and received or cancelled returns cannot be changed', async () => {
      const rose = await newVariant();
      await stock(rose.id, 5);
      const order = await posSale({
        lines: [{ variantId: rose.id, qty: 3 }],
        expectedTotal: '3000',
      });
      const ra = await authorize(order, [
        { line: 0, qty: 1, decision: 'restock' },
      ]);
      const first = await receive('owner', ra.id).expect(200);
      const second = await receive('owner', ra.id).expect(200);
      expect(second.body).toEqual(first.body);
      expect(await movementsOf(ra.id)).toHaveLength(1);
      expect(await physical(rose.id)).toBe(3);

      await as('owner').post(`/returns/${ra.id}/cancel`).expect(409);
      await as('owner')
        .patch(`/returns/${ra.id}`, { note: 'late' })
        .expect(409);

      const dropped = await authorize(order, [
        { line: 0, qty: 1, decision: 'write_off' },
      ]);
      await as('owner').post(`/returns/${dropped.id}/cancel`).expect(200);
      const again = await as('owner')
        .post(`/returns/${dropped.id}/cancel`)
        .expect(200);
      expect(again.body.state).toBe('cancelled');
      expect(again.body.cancelledAt).not.toBeNull();
      await receive('owner', dropped.id).expect(409);
      await as('owner')
        .patch(`/returns/${dropped.id}`, { note: 'late' })
        .expect(409);
      const rows = await db
        .select()
        .from(stateChanges)
        .where(
          and(
            eq(stateChanges.entityType, 'return'),
            eq(stateChanges.entityId, dropped.id),
          ),
        )
        .orderBy(asc(stateChanges.id));
      expect(rows.map((r) => r.nextState)).toEqual(['authorized', 'cancelled']);
      await as('owner').post(`/returns/${randomUUID()}/cancel`).expect(404);
      await receive('owner', randomUUID()).expect(404);
    });

    it('receives one return once when two receives race', async () => {
      const rose = await newVariant();
      await stock(rose.id, 5);
      const order = await posSale({
        lines: [{ variantId: rose.id, qty: 2 }],
        expectedTotal: '2000',
      });
      const ra = await authorize(order, [
        { line: 0, qty: 2, decision: 'restock' },
      ]);
      const results = await Promise.all([
        receive('owner', ra.id),
        receive('florist', ra.id),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect(await movementsOf(ra.id)).toHaveLength(1);
      expect(await physical(rose.id)).toBe(5);
    });
  });

  describe('PATCH /returns/{id}', () => {
    it('changes reason, note and items, and checks them like a new return', async () => {
      const rose = await newVariant();
      await stock(rose.id, 5);
      const order = await posSale({
        lines: [{ variantId: rose.id, qty: 2 }],
        expectedTotal: '2000',
      });
      const ra = await authorize(order, [
        { line: 0, qty: 1, decision: 'write_off' },
      ]);
      const line = order.items[0]!.id;

      await as('owner').patch(`/returns/${ra.id}`, {}).expect(400);
      await as('owner')
        .patch(`/returns/${ra.id}`, { reason: 'other' })
        .expect(400);
      await as('owner')
        .patch(`/returns/${ra.id}`, {
          items: [{ orderItemId: line, qty: 3, decision: 'write_off' }],
        })
        .expect(409);
      await as('courier').patch(`/returns/${ra.id}`, { note: 'x' }).expect(403);
      await as('owner')
        .patch(`/returns/${randomUUID()}`, { note: 'x' })
        .expect(404);

      const { body } = await as('owner')
        .patch(`/returns/${ra.id}`, {
          reason: 'other',
          note: 'Customer changed plans',
          items: [
            { orderItemId: line, qty: 1, decision: 'restock' },
            { orderItemId: line, qty: 1, decision: 'not_returned' },
          ],
        })
        .expect(200);
      expect(body).toMatchObject({
        reason: 'other',
        note: 'Customer changed plans',
        state: 'authorized',
      });
      expect(
        body.items.map((i: { qty: number; decision: string }) => [
          i.qty,
          i.decision,
        ]),
      ).toEqual([
        [1, 'restock'],
        [1, 'not_returned'],
      ]);
      const cleared = await as('owner')
        .patch(`/returns/${ra.id}`, { reason: 'quality', note: null })
        .expect(200);
      expect(cleared.body.note).toBeNull();
    });
  });

  describe('reads', () => {
    it('hides costs without inventory:costs, shows them to the owner', async () => {
      expect(permissionsOf('florist')).not.toContain('inventory:costs');
      expect(permissionsOf('owner')).toContain('inventory:costs');
      const rose = await newVariant();
      await stock(rose.id, 5, 150n);
      const order = await posSale({
        lines: [{ variantId: rose.id, qty: 2 }],
        expectedTotal: '2000',
      });
      const ra = await authorize(order, [
        { line: 0, qty: 2, decision: 'write_off' },
      ]);
      const received = await receive('florist', ra.id).expect(200);
      expect(received.body.totalCost).toBeNull();
      expect(received.body.items[0].cost).toBeNull();

      const asFlorist = await as('florist')
        .get(`/returns/${ra.id}`)
        .expect(200);
      expect(asFlorist.body.totalCost).toBeNull();
      expect(asFlorist.body.items[0].cost).toBeNull();
      const asOwner = await as('owner').get(`/returns/${ra.id}`).expect(200);
      expect(asOwner.body.totalCost).toBe('300');
      expect(asOwner.body.items[0].cost).toBe('300');
      await as('courier').get(`/returns/${ra.id}`).expect(403);
      await as('owner').get(`/returns/${randomUUID()}`).expect(404);
      await as('owner').get('/returns/not-a-uuid').expect(400);
    });

    it('lists newest first with filters and pages, and scopes a florist', async () => {
      const rose = await newVariant();
      await stock(rose.id, 10);
      const order = await posSale({
        lines: [{ variantId: rose.id, qty: 3 }],
        expectedTotal: '3000',
      });
      const a = await authorize(order, [
        { line: 0, qty: 1, decision: 'write_off' },
      ]);
      const b = await authorize(order, [
        { line: 0, qty: 1, decision: 'restock' },
        { line: 0, qty: 1, decision: 'not_returned' },
      ]);
      await receive('owner', b.id).expect(200);

      const elsewhereVariant = await newVariant();
      await stock(elsewhereVariant.id, 2, 100n, OTHER_SHOP);
      const elsewhere = await posSale(
        {
          lines: [{ variantId: elsewhereVariant.id, qty: 1 }],
          expectedTotal: '1000',
        },
        OTHER_SHOP,
      );
      const far = await authorize(elsewhere, [
        { line: 0, qty: 1, decision: 'write_off' },
      ]);

      const byOrder = await as('owner')
        .get(`/returns?orderNumber=${order.number}`)
        .expect(200);
      expect(byOrder.body.items.map((r: ReturnBody) => r.id)).toEqual([
        b.id,
        a.id,
      ]);
      expect(byOrder.body.items[0]).toMatchObject({
        orderNumber: order.number,
        itemCount: 2,
        state: 'received',
        totalCost: '100',
      });
      expect(byOrder.body.items[0].items).toBeUndefined();
      const received = await as('owner')
        .get(`/returns?orderNumber=${order.number}&state=received`)
        .expect(200);
      expect(received.body.items.map((r: ReturnBody) => r.id)).toEqual([b.id]);
      const none = await as('owner')
        .get('/returns?orderNumber=R000000000')
        .expect(200);
      expect(none.body.items).toEqual([]);

      const page = await as('owner')
        .get(`/returns?orderNumber=${order.number}&limit=1`)
        .expect(200);
      expect(page.body.items.map((r: ReturnBody) => r.id)).toEqual([b.id]);
      expect(page.body.nextCursor).toEqual(expect.any(String));
      const next = await as('owner')
        .get(
          `/returns?orderNumber=${order.number}&limit=1&cursor=${page.body.nextCursor}`,
        )
        .expect(200);
      expect(next.body.items.map((r: ReturnBody) => r.id)).toEqual([a.id]);
      expect(next.body.nextCursor).toBeNull();

      const atOther = await as('owner')
        .get(`/returns?locationId=${OTHER_SHOP}`)
        .expect(200);
      expect(atOther.body.items.map((r: ReturnBody) => r.id)).toContain(far.id);
      expect(
        atOther.body.items.every(
          (r: ReturnBody) => r.locationId === OTHER_SHOP,
        ),
      ).toBe(true);

      // A florist of SHOP sees SHOP only.
      const own = await as('florist').get('/returns?limit=200').expect(200);
      const ids = own.body.items.map((r: ReturnBody) => r.id);
      expect(ids).toContain(a.id);
      expect(ids).not.toContain(far.id);
      await as('florist').get(`/returns/${far.id}`).expect(403);
      await as('florist').get(`/returns?locationId=${OTHER_SHOP}`).expect(403);
      await as('florist').get('/returns?state=bogus').expect(400);
      await as('courier').get('/returns').expect(403);
      await http().get('/returns').expect(401);
    });
  });
});
