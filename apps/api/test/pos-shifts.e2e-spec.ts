// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  prices,
  products,
  productVariants,
} from '../src/catalog/catalog.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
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
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import { payments } from '../src/payments/payments.schema.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import { cashOperations, cashShifts } from '../src/pos/pos.schema.js';
import { INVARIANTS } from '../src/seed/invariants.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** Every slug, SKU and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

describe('POS cash shifts (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let STORE_A: string;
  let STORE_B: string;
  let STORE_C: string;
  let WAREHOUSE: string;
  let counter = 0;
  const userIds: string[] = [];
  const sessions: Record<string, string> = {};

  const unique = () => `${TAG}-${++counter}`;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) =>
      http().get(url).set('Authorization', `Bearer ${sessions[who]}`),
    post: (url: string, body: object = {}, key?: string) => {
      const req = http()
        .post(url)
        .set('Authorization', `Bearer ${sessions[who]}`);
      if (key) req.set('Idempotency-Key', key);
      return req.send(body);
    },
    patch: (url: string, body: object) =>
      http()
        .patch(url)
        .set('Authorization', `Bearer ${sessions[who]}`)
        .send(body),
  });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-shifts-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    sessions[who] = (await app.get(SessionStore).create(user.id)).token;
    return user.id;
  };

  const openShift = (who: string, locationId: string, openingCash: string) =>
    as(who).post(`/pos/locations/${locationId}/shift`, { openingCash });

  const cashOp = (
    who: string,
    shiftId: string,
    kind: 'cash_in' | 'cash_out',
    amount: string,
    key: string = randomUUID(),
  ) =>
    as(who).post(
      `/pos/shifts/${shiftId}/operations`,
      { kind, amount, reason: 'Test' },
      key,
    );

  const closeShift = (
    who: string,
    shiftId: string,
    countedCash: string,
    note?: string,
  ) =>
    as(who).post(`/pos/shifts/${shiftId}/close`, {
      countedCash,
      ...(note ? { note } : {}),
    });

  /** A priced active product with `qty` pieces at the store. */
  const newVariant = async (
    locationId: string,
    price: string,
    qty = 50,
  ): Promise<string> => {
    const id = unique();
    const { body } = await as('owner')
      .post('/products', { name: `Flower ${id}`, slug: id, sku: id, price })
      .expect(201);
    await as('owner')
      .patch(`/products/${body.id}`, { status: 'active' })
      .expect(200);
    const variantId = body.variants[0].id as string;
    await receiveStock(db, app.get(StockLedger), locationId, variantId, qty);
    return variantId;
  };

  const sell = (
    who: string,
    locationId: string,
    variantId: string,
    total: string,
    method: 'pos_cash' | 'pos_card' = 'pos_cash',
    key: string = randomUUID(),
    cashDue: string = total,
  ) =>
    http()
      .post('/pos/sales')
      .set('Authorization', `Bearer ${sessions[who]}`)
      .set('Idempotency-Key', key)
      .send({
        locationId,
        lines: [{ variantId, qty: 1 }],
        paymentMethod: method,
        expectedTotal: total,
        ...(method === 'pos_cash' ? { expectedCashDue: cashDue } : {}),
      });

  const shiftRows = (locationId: string) =>
    db.select().from(cashShifts).where(eq(cashShifts.locationId, locationId));

  const operationCount = async (shiftId: string) =>
    (
      await db
        .select({ id: cashOperations.id })
        .from(cashOperations)
        .where(eq(cashOperations.shiftId, shiftId))
    ).length;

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
    [STORE_A, STORE_B, STORE_C] = (
      await Promise.all([shop('a'), shop('b'), shop('c')])
    ).map((l) => l.id);
    WAREHOUSE = (
      await directory.create({
        name: `${TAG} warehouse`,
        kind: 'warehouse',
        address: 'Test street 2',
        hours: [],
      })
    ).id;

    await staff('owner', 'owner', []);
    await staff('admin', 'admin', []);
    await staff('florist', 'florist', [STORE_A]);
    await staff('florist2', 'florist', [STORE_A]);
    await staff('courier', 'courier', [STORE_A]);
  });

  afterAll(async () => {
    if (!app) return;
    const locationIds = [STORE_A, STORE_B, STORE_C, WAREHOUSE].filter(Boolean);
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
        await db.delete(orders).where(inArray(orders.id, ours));
      }
      await purgeStock(db, locationIds);
    }
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    if (userIds.length)
      await db.delete(users).where(inArray(users.id, userIds));
    if (locationIds.length) {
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
        await db.delete(prices).where(inArray(prices.variantId, variantIds));
      }
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ids));
      await db.delete(products).where(inArray(products.id, ids));
    }
    await app.close();
  });

  describe('a store without an open shift', () => {
    it('cannot sell: 409 shift_not_open, nothing written', async () => {
      const variantId = await newVariant(STORE_A, '300', 5);
      const { body } = await sell('florist', STORE_A, variantId, '300').expect(
        409,
      );
      expect(body.code).toBe('shift_not_open');
      const made = await db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.locationId, STORE_A));
      expect(made).toEqual([]);
    });

    it('reports no current shift and no last closed one', async () => {
      const { body } = await as('florist')
        .get(`/pos/locations/${STORE_A}/shift`)
        .expect(200);
      expect(body).toEqual({ current: null, lastClosed: null });
    });
  });

  describe('the day of a drawer', () => {
    let shiftId: string;
    let variantId: string;
    let cashOrderNumber: string;

    it('opens with the counted cash, naming the florist', async () => {
      const { body } = await openShift('florist', STORE_A, '500').expect(201);
      shiftId = body.id;
      expect(body).toMatchObject({
        locationId: STORE_A,
        state: 'open',
        openingCash: '500',
        openedBy: { name: 'E2E florist' },
        closedAt: null,
        closedBy: null,
        countedCash: null,
        closeNote: null,
        summary: {
          cashPayments: { count: 0, amount: '0' },
          cardPayments: { count: 0, amount: '0' },
          cashIn: '0',
          cashOut: '0',
          expectedCash: '500',
          difference: null,
        },
      });
    });

    it('refuses a second open with the id of the open shift', async () => {
      const { body } = await openShift('florist2', STORE_A, '1').expect(409);
      expect(body).toMatchObject({ code: 'shift_already_open', shiftId });
      expect(await shiftRows(STORE_A)).toHaveLength(1);
    });

    it('shows the open shift as current', async () => {
      const { body } = await as('florist2')
        .get(`/pos/locations/${STORE_A}/shift`)
        .expect(200);
      expect(body.current.id).toBe(shiftId);
      expect(body.lastClosed).toBeNull();
    });

    it('sells for cash and by card; the totals follow', async () => {
      variantId = await newVariant(STORE_A, '300', 20);
      const cash = await sell('florist', STORE_A, variantId, '300').expect(201);
      cashOrderNumber = cash.body.number;
      const cardVariant = await newVariant(STORE_A, '200', 20);
      await sell('florist2', STORE_A, cardVariant, '200', 'pos_card').expect(
        201,
      );

      const { body } = await as('florist').get(`/pos/shifts/${shiftId}`);
      expect(body.summary).toMatchObject({
        cashPayments: { count: 1, amount: '300' },
        cardPayments: { count: 1, amount: '200' },
        expectedCash: '800',
        difference: null,
      });
    });

    it('takes cash in and cash out; expected cash is 750', async () => {
      await cashOp('florist', shiftId, 'cash_in', '100').expect(201);
      const out = await cashOp('florist2', shiftId, 'cash_out', '150').expect(
        201,
      );
      expect(out.body).toMatchObject({
        shiftId,
        kind: 'cash_out',
        method: 'cash',
        amount: '150',
        reason: 'Test',
        orderId: null,
        orderNumber: null,
        user: { name: 'E2E florist2' },
      });
      const { body } = await as('owner').get(`/pos/shifts/${shiftId}`);
      expect(body.summary).toMatchObject({
        cashIn: '100',
        cashOut: '150',
        expectedCash: '750',
      });
    });

    it('lists the operations newest first, payments with order numbers', async () => {
      const { body } = await as('florist')
        .get(`/pos/shifts/${shiftId}/operations`)
        .expect(200);
      expect(body.items.map((o: { kind: string }) => o.kind)).toEqual([
        'cash_out',
        'cash_in',
        'payment',
        'payment',
      ]);
      const cashPayment = body.items.find(
        (o: { method: string; kind: string }) =>
          o.kind === 'payment' && o.method === 'cash',
      );
      expect(cashPayment).toMatchObject({
        amount: '300',
        orderNumber: cashOrderNumber,
        reason: null,
      });
      expect(cashPayment.orderId).toEqual(expect.any(String));

      const first = await as('florist')
        .get(`/pos/shifts/${shiftId}/operations?limit=3`)
        .expect(200);
      expect(first.body.items).toHaveLength(3);
      expect(first.body.nextCursor).not.toBeNull();
      const rest = await as('florist')
        .get(
          `/pos/shifts/${shiftId}/operations?limit=3&cursor=${first.body.nextCursor}`,
        )
        .expect(200);
      expect(rest.body.items).toHaveLength(1);
      expect(rest.body.nextCursor).toBeNull();
    });

    it('refuses a cash out above the expected cash', async () => {
      const { body } = await cashOp(
        'florist',
        shiftId,
        'cash_out',
        '751',
      ).expect(409);
      expect(body.code).toBe('insufficient_cash');
      expect(await operationCount(shiftId)).toBe(4);
    });

    it('writes one operation for a repeated key, and refuses a key of another shift', async () => {
      const key = randomUUID();
      const first = await cashOp('florist', shiftId, 'cash_in', '10', key);
      const again = await cashOp('florist', shiftId, 'cash_in', '10', key);
      expect(first.status).toBe(201);
      expect(again.status).toBe(201);
      expect(again.body.id).toBe(first.body.id);
      expect(await operationCount(shiftId)).toBe(5);

      // The same key on a shift of another store.
      const other = await openShift('owner', STORE_B, '0').expect(201);
      await cashOp('owner', other.body.id, 'cash_in', '10', key).expect(409);
      expect(await operationCount(other.body.id)).toBe(0);
      await closeShift('owner', other.body.id, '0').expect(200);
    });

    it('validates the operation body and the key', async () => {
      const url = `/pos/shifts/${shiftId}/operations`;
      const key = randomUUID();
      const good = { kind: 'cash_in', amount: '5', reason: 'Change' };
      await as('florist').post(url, good).expect(400);
      await as('florist').post(url, good, 'nope').expect(400);
      await as('florist')
        .post(url, { ...good, amount: '0' }, key)
        .expect(400);
      await as('florist')
        .post(url, { ...good, amount: '-5' }, key)
        .expect(400);
      await as('florist')
        .post(url, { ...good, reason: '' }, key)
        .expect(400);
      await as('florist')
        .post(url, { ...good, kind: 'payment' }, key)
        .expect(400);
      await as('florist').post(url, good, key).expect(201);
      await as('florist').get(`/pos/shifts/${randomUUID()}`).expect(404);
      await as('florist').get('/pos/shifts/not-a-uuid').expect(400);
    });

    it('closes with a count: stored expected, counted and the difference', async () => {
      // Bring the expected cash back to 750 first: 10 + 5 were added above.
      await cashOp('florist', shiftId, 'cash_out', '15').expect(201);
      const { body } = await closeShift(
        'florist2',
        shiftId,
        '740',
        'Ten short',
      ).expect(200);
      expect(body).toMatchObject({
        state: 'closed',
        openedBy: { name: 'E2E florist' },
        closedBy: { name: 'E2E florist2' },
        countedCash: '740',
        closeNote: 'Ten short',
        summary: {
          cashPayments: { count: 1, amount: '300' },
          cardPayments: { count: 1, amount: '200' },
          expectedCash: '750',
          difference: '-10',
        },
      });
      expect(body.closedAt).toEqual(expect.any(String));
      const [row] = await db
        .select()
        .from(cashShifts)
        .where(eq(cashShifts.id, shiftId));
      expect(row.expectedCash).toBe(750n);
      expect(row.countedCash).toBe(740n);
    });

    it('refuses an operation, a second close and a sale after the close', async () => {
      const count = await operationCount(shiftId);
      const op = await cashOp('florist', shiftId, 'cash_in', '1').expect(409);
      expect(op.body.code).toBe('shift_closed');
      const again = await closeShift('florist', shiftId, '0').expect(409);
      expect(again.body.code).toBe('shift_closed');
      const sale = await sell('florist', STORE_A, variantId, '300').expect(409);
      expect(sale.body.code).toBe('shift_not_open');
      expect(await operationCount(shiftId)).toBe(count);
    });

    it('still returns an earlier sale for its key after the close', async () => {
      // Opened again so that the first sale of the key can be made.
      const open = await openShift('florist', STORE_A, '740').expect(201);
      const key = randomUUID();
      const first = await sell(
        'florist',
        STORE_A,
        variantId,
        '300',
        'pos_cash',
        key,
      ).expect(201);
      await closeShift('florist', open.body.id, '1040').expect(200);
      const repeat = await sell(
        'florist',
        STORE_A,
        variantId,
        '300',
        'pos_cash',
        key,
      ).expect(201);
      expect(repeat.body.id).toBe(first.body.id);
      expect(await operationCount(open.body.id)).toBe(1);
    });

    it('offers the last count for the next opening', async () => {
      const { body } = await as('florist')
        .get(`/pos/locations/${STORE_A}/shift`)
        .expect(200);
      expect(body.current).toBeNull();
      expect(body.lastClosed).toMatchObject({ countedCash: '1040' });
      expect(body.lastClosed.closedAt).toEqual(expect.any(String));
    });
  });

  describe('concurrency', () => {
    it('lets exactly one of two parallel opens win', async () => {
      const results = await Promise.all([
        openShift('owner', STORE_C, '100'),
        openShift('admin', STORE_C, '200'),
      ]);
      const statuses = results.map((r) => r.status).sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);
      const loser = results.find((r) => r.status === 409)!;
      expect(loser.body.code).toBe('shift_already_open');
      expect(await shiftRows(STORE_C)).toHaveLength(1);
    });

    it('makes sales in flight count in the close, and refuses the late ones', async () => {
      const [shift] = await shiftRows(STORE_C);
      const variants = await Promise.all(
        Array.from({ length: 6 }, () => newVariant(STORE_C, '100', 5)),
      );
      const calls = variants.map((v) => sell('owner', STORE_C, v, '100'));
      const closing = closeShift('admin', shift.id, '0');
      const [closed, ...sales] = await Promise.all([closing, ...calls]);
      expect(closed.status).toBe(200);
      const sold = sales.filter((s) => s.status === 201);
      for (const refused of sales.filter((s) => s.status !== 201)) {
        expect(refused.status).toBe(409);
        expect(refused.body.code).toBe('shift_not_open');
      }
      // The stored expected cash includes every sale that was committed.
      const { body } = await as('owner').get(`/pos/shifts/${shift.id}`);
      expect(body.summary.cashPayments.count).toBe(sold.length);
      expect(body.summary.expectedCash).toBe(
        String(Number(shift.openingCash) + sold.length * 100),
      );
      expect(await operationCount(shift.id)).toBe(sold.length);
    });

    it('refuses a sale that waited for a close with shift_not_open', async () => {
      const { body: opened } = await openShift('owner', STORE_C, '0').expect(
        201,
      );
      const variant = await newVariant(STORE_C, '100', 5);
      let sale: Promise<request.Response> | undefined;
      // Hold the shift as a close does, start a sale, close once it waits.
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`select id from cash_shifts where id = ${opened.id} for update`,
        );
        sale = sell('owner', STORE_C, variant, '100').then((r) => r);
        const deadline = Date.now() + 10_000;
        for (;;) {
          const waiting = await db.execute<{ n: number }>(sql`
            select count(*)::int as n from pg_stat_activity
            where datname = current_database()
              and wait_event_type = 'Lock'
              and query ilike '%cash_shifts%for share%'
          `);
          if (waiting.rows[0]!.n > 0) break;
          if (Date.now() > deadline) throw new Error('The sale never waited');
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        await tx.execute(sql`
          update cash_shifts
          set closed_by = ${userIds[0]}, closed_at = clock_timestamp(),
              expected_cash = 0, counted_cash = 0
          where id = ${opened.id}
        `);
      });
      const refused = await sale!;
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('shift_not_open');
      expect(await operationCount(opened.id)).toBe(0);
    });
  });

  describe('access', () => {
    let shiftB: string;

    beforeAll(async () => {
      const { body } = await openShift('owner', STORE_B, '10').expect(201);
      shiftB = body.id;
    });

    it('keeps a florist to the shifts of their stores', async () => {
      await openShift('florist', STORE_B, '0').expect(403);
      await as('florist').get(`/pos/locations/${STORE_B}/shift`).expect(403);
      await as('florist').get(`/pos/shifts/${shiftB}`).expect(403);
      await as('florist').get(`/pos/shifts/${shiftB}/operations`).expect(403);
      await cashOp('florist', shiftB, 'cash_in', '5').expect(403);
      await closeShift('florist', shiftB, '10').expect(403);
      await as('florist').get(`/pos/shifts?locationId=${STORE_B}`).expect(403);
      expect(await operationCount(shiftB)).toBe(0);
      expect((await shiftRows(STORE_B)).some((s) => !s.closedAt)).toBe(true);
    });

    it('lists only the shifts of the stores of a florist, newest first', async () => {
      const { body } = await as('florist').get('/pos/shifts?limit=200');
      const locationIds = new Set(
        body.items.map((s: { locationId: string }) => s.locationId),
      );
      expect([...locationIds]).toEqual([STORE_A]);
      const ids = body.items.map((s: { id: string }) => s.id);
      expect(ids).toEqual([...ids].sort((a, b) => (a < b ? 1 : -1)));
      expect(ids.length).toBeGreaterThanOrEqual(2);
    });

    it('lets the owner list every store, filter by store and by state', async () => {
      const mine = await as('owner').get(`/pos/shifts?locationId=${STORE_B}`);
      expect(mine.status).toBe(200);
      expect(mine.body.items.length).toBeGreaterThanOrEqual(2);
      const open = await as('owner')
        .get(`/pos/shifts?locationId=${STORE_B}&state=open`)
        .expect(200);
      expect(open.body.items.map((s: { id: string }) => s.id)).toEqual([
        shiftB,
      ]);
      const closed = await as('admin')
        .get(`/pos/shifts?locationId=${STORE_B}&state=closed`)
        .expect(200);
      expect(
        closed.body.items.every((s: { state: string }) => s.state === 'closed'),
      ).toBe(true);
      const page = await as('owner')
        .get(`/pos/shifts?locationId=${STORE_B}&limit=1`)
        .expect(200);
      expect(page.body.items).toHaveLength(1);
      expect(page.body.nextCursor).not.toBeNull();
      await as('owner').get('/pos/shifts?state=nope').expect(400);
    });

    it('gives a courier nothing, and an anonymous caller 401', async () => {
      await openShift('courier', STORE_A, '0').expect(403);
      await as('courier').get('/pos/shifts').expect(403);
      await as('courier').get(`/pos/shifts/${shiftB}`).expect(403);
      await cashOp('courier', shiftB, 'cash_in', '5').expect(403);
      await closeShift('courier', shiftB, '10').expect(403);
      await http().get('/pos/shifts').expect(401);
    });

    it('opens only at an active store, with a valid opening cash', async () => {
      await openShift('owner', WAREHOUSE, '0').expect(404);
      await openShift('owner', randomUUID(), '0').expect(404);
      await as('owner').get(`/pos/locations/${WAREHOUSE}/shift`).expect(404);
      await openShift('owner', STORE_A, '-1').expect(400);
      await openShift('owner', STORE_A, '1.5').expect(400);
      await as('owner').post(`/pos/locations/${STORE_A}/shift`, {}).expect(400);
    });

    it('lets the owner close a shift opened by someone else', async () => {
      await closeShift('owner', shiftB, '10').expect(200);
    });
  });

  it('leaves the shift invariants intact', async () => {
    const mine = (
      await db
        .select({ id: cashShifts.id })
        .from(cashShifts)
        .where(inArray(cashShifts.locationId, [STORE_A, STORE_B, STORE_C]))
    ).map((s) => s.id);
    expect(mine.length).toBeGreaterThan(0);
    for (const name of [
      'pos_payments_have_cash_operation',
      'cash_operations_inside_shift',
      'closed_shift_expected_cash_adds_up',
      'shift_expected_cash_never_negative',
    ]) {
      const invariant = INVARIANTS.find((i) => i.name === name)!;
      const result = await db.execute<Record<string, unknown>>(
        sql`select v.* from (${invariant.query}) v`,
      );
      if (name === 'pos_payments_have_cash_operation') {
        const orderIds = (
          await db
            .select({ id: orders.id })
            .from(orders)
            .where(inArray(orders.locationId, [STORE_A, STORE_B, STORE_C]))
        ).map((o) => o.id);
        expect(
          result.rows.filter((r) => orderIds.includes(r.order_id as string)),
          name,
        ).toEqual([]);
      } else {
        expect(
          result.rows.filter((r) => mine.includes(r.shift_id as string)),
          name,
        ).toEqual([]);
      }
    }
  });
});
