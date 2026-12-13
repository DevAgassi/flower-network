// Uses the real PostgreSQL and Redis: run `pnpm infra:up`. The app runs over
// its own database (created here, dropped afterwards): the cash rounding step
// is a network setting, and changing it in the shared development database
// would break the cash sales of specs that run at the same time.
import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { count, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { loadEnv } from '../src/config/env-files.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { StockLedger } from '../src/inventory/stock-ledger.service.js';
import { LocationsService } from '../src/locations/locations.service.js';
import { orders } from '../src/orders/orders.schema.js';
import { payments, refunds } from '../src/payments/payments.schema.js';
import { cashOperations, cashShifts } from '../src/pos/pos.schema.js';
import { INVARIANTS } from '../src/seed/invariants.js';
import { dropDatabase, prepareDatabase } from '../src/seed/target-database.js';
import { receiveStock } from './stock-helpers.js';

const DATABASE_NAME = `flower_pos_rounding_e2e_${randomUUID().slice(0, 8).replace(/-/g, '')}`;

describe('Cash rounding at the counter (e2e)', () => {
  const adminUrl = loadEnv().DATABASE_URL;
  let app: INestApplication<App>;
  let pool: pg.Pool;
  let db: Database;
  let STORE: string;
  let owner: string;
  let counter = 0;
  const cartTokens: string[] = [];

  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${who}`),
    post: (url: string, body: object = {}) =>
      http().post(url).set('Authorization', `Bearer ${who}`).send(body),
    patch: (url: string, body: object) =>
      http().patch(url).set('Authorization', `Bearer ${who}`).send(body),
  });
  const unique = () => `rounding-${++counter}`;

  /** A priced active product with stock at the store. */
  const variant = async (price: string, qty = 5): Promise<string> => {
    const id = unique();
    const { body } = await as(owner)
      .post('/products', { name: `Flower ${id}`, slug: id, sku: id, price })
      .expect(201);
    await as(owner)
      .patch(`/products/${body.id}`, { status: 'active' })
      .expect(200);
    const variantId = body.variants[0].id as string;
    await receiveStock(db, app.get(StockLedger), STORE, variantId, qty);
    return variantId;
  };

  const setStep = (cashRoundingStep: number | null) =>
    as(owner).patch('/settings', { cashRoundingStep });

  const openShift = async (openingCash = '0') =>
    (
      await as(owner)
        .post(`/pos/locations/${STORE}/shift`, { openingCash })
        .expect(201)
    ).body;

  const currentShift = async () =>
    (await as(owner).get(`/pos/locations/${STORE}/shift`).expect(200)).body
      .current;

  const closeShift = async () => {
    const shift = await currentShift();
    await as(owner)
      .post(`/pos/shifts/${shift.id}/close`, {
        countedCash: shift.summary.expectedCash,
      })
      .expect(200);
  };

  const sellBody = (
    variantId: string,
    expectedTotal: string,
    paymentMethod: 'pos_cash' | 'pos_card',
    expectedCashDue?: string,
  ) => ({
    locationId: STORE,
    lines: [{ variantId, qty: 1 }],
    paymentMethod,
    expectedTotal,
    ...(expectedCashDue === undefined ? {} : { expectedCashDue }),
  });

  const sell = (body: object) =>
    http()
      .post('/pos/sales')
      .set('Authorization', `Bearer ${owner}`)
      .set('Idempotency-Key', randomUUID())
      .send(body);

  /** A cash sale of one piece at `price` with the right cash due. */
  const cashSale = async (price: string, cashDue: string) => {
    const v = await variant(price);
    return (await sell(sellBody(v, price, 'pos_cash', cashDue)).expect(201))
      .body;
  };

  const orderCount = async () =>
    (await db.select({ n: count() }).from(orders))[0]!.n;

  const summary = async () => (await currentShift()).summary;

  beforeAll(async () => {
    const url = await prepareDatabase(adminUrl, DATABASE_NAME);
    pool = new pg.Pool({ connectionString: url, max: 6 });
    pool.on('error', () => undefined);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DATABASE)
      .useValue(drizzle({ client: pool }) as Database)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);

    STORE = (
      await app.get(LocationsService).create({
        name: 'Rounding store',
        kind: 'store',
        address: 'Test street 1',
        latitude: 50.45,
        longitude: 30.52,
        hours: [],
      })
    ).id;
    const user = await app.get(UsersService).create({
      email: `e2e-rounding-${randomUUID()}@example.com`,
      name: 'E2E owner',
      password: randomUUID(),
      role: 'owner',
      locationIds: [],
    });
    owner = (await app.get(SessionStore).create(user.id)).token;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await dropDatabase(adminUrl, DATABASE_NAME);
  }, 60_000);

  it('copies the step into the shift at open and keeps it when the setting changes', async () => {
    await setStep(50).expect(200);
    const shift = await openShift();
    expect(shift.cashRoundingStep).toBe(50);

    await setStep(10).expect(200);
    expect((await currentShift()).cashRoundingStep).toBe(50);
    // The open shift keeps rounding to 50, not to the new step 10.
    const v = await variant('12345');
    const sale = await sell(sellBody(v, '12345', 'pos_cash', '12350')).expect(
      201,
    );
    expect(sale.body.payment.cashRounding).toBe('5');

    await closeShift();
    const next = await openShift();
    expect(next.cashRoundingStep).toBe(10);
    await closeShift();

    await setStep(null).expect(200);
    const plain = await openShift();
    expect(plain.cashRoundingStep).toBeNull();
    await closeShift();
    await setStep(50).expect(200);
  });

  describe('with step 50', () => {
    beforeAll(async () => {
      await setStep(50).expect(200);
      await openShift('0');
    });

    afterAll(async () => {
      await closeShift();
    });

    it('rounds 12345 up: the payment is exact, the rounding +5, the drawer +12350', async () => {
      const before = await summary();
      const sale = await cashSale('12345', '12350');
      expect(sale.total).toBe('12345');
      expect(sale.payment).toMatchObject({
        method: 'pos_cash',
        amount: '12345',
        cashRounding: '5',
      });
      const after = await summary();
      expect(after.cashPaymentsRounding).toBe(
        (BigInt(before.cashPaymentsRounding) + 5n).toString(),
      );
      expect(BigInt(after.expectedCash) - BigInt(before.expectedCash)).toBe(
        12350n,
      );
      const shift = await currentShift();
      const { body: operations } = await as(owner)
        .get(`/pos/shifts/${shift.id}/operations`)
        .expect(200);
      expect(operations.items[0]).toMatchObject({
        kind: 'payment',
        method: 'cash',
        amount: '12345',
        cashRounding: '5',
      });
    });

    it('rounds 12320 down and 12380 up', async () => {
      const down = await cashSale('12320', '12300');
      expect(down.payment.cashRounding).toBe('-20');
      const up = await cashSale('12380', '12400');
      expect(up.payment.cashRounding).toBe('20');
    });

    it('does not round a card payment and refuses a cash due with it', async () => {
      const v = await variant('12345');
      const { body } = await sell(sellBody(v, '12345', 'pos_card')).expect(201);
      expect(body.payment).toMatchObject({
        amount: '12345',
        cashRounding: '0',
      });

      const w = await variant('12345');
      await sell(sellBody(w, '12345', 'pos_card', '12345')).expect(400);
    });

    it('needs the cash due for a cash sale', async () => {
      const v = await variant('12345');
      const before = await orderCount();
      await sell(sellBody(v, '12345', 'pos_cash')).expect(400);
      expect(await orderCount()).toBe(before);
    });

    it('refuses a wrong cash due with the new one and writes nothing', async () => {
      const v = await variant('12345');
      const before = await orderCount();
      const operations = (await db.select().from(cashOperations)).length;
      const { body } = await sell(
        sellBody(v, '12345', 'pos_cash', '12345'),
      ).expect(409);
      expect(body).toMatchObject({
        code: 'pos_total_changed',
        total: '12345',
        cashDue: '12350',
      });
      expect(await orderCount()).toBe(before);
      expect((await db.select().from(cashOperations)).length).toBe(operations);
    });

    it('refuses a cash total that rounds to zero', async () => {
      const v = await variant('24');
      const before = await orderCount();
      const { body } = await sell(sellBody(v, '24', 'pos_cash', '0')).expect(
        409,
      );
      expect(body.code).toBe('cash_rounds_to_zero');
      expect(await orderCount()).toBe(before);
      // By card it sells.
      await sell(sellBody(v, '24', 'pos_card')).expect(201);
    });

    it('rounds a cash handover the same way and refuses a wrong cash due', async () => {
      const variantId = await variant('12345');
      const { body: cart } = await http()
        .post('/cart')
        .send({ locationId: STORE })
        .expect(201);
      cartTokens.push(cart.token);
      await http()
        .put(`/cart/items/${variantId}`)
        .set('X-Cart-Token', cart.token)
        .send({ qty: 1 })
        .expect(200);
      const { body: placed } = await http()
        .post('/orders')
        .set('X-Cart-Token', cart.token)
        .send({
          contact: {
            name: 'Buyer',
            phone: `+380 50 ${randomInt(100, 999)} 12 34`,
          },
          shipment: { method: 'pickup' },
          paymentMethod: 'in_store',
        })
        .expect(201);
      const number = placed.order.number as string;
      for (const event of ['start_assembly', 'mark_ready']) {
        await as(owner)
          .post(`/orders/${number}/transitions`, { event })
          .expect(200);
      }
      const handover = (cashDue: string) =>
        as(owner).post(`/pos/pickups/${number}/handover`, {
          payment: { method: 'pos_cash', amount: '12345', cashDue },
        });

      const wrong = await handover('12345').expect(409);
      expect(wrong.body).toMatchObject({
        code: 'pos_total_changed',
        total: '12345',
        cashDue: '12350',
      });
      const before = await summary();
      const { body } = await handover('12350').expect(200);
      expect(body.payment).toMatchObject({
        amount: '12345',
        cashRounding: '5',
      });
      const after = await summary();
      expect(BigInt(after.expectedCash) - BigInt(before.expectedCash)).toBe(
        12350n,
      );
    });

    it('pays a cash refund out rounded and checks the drawer against the payout', async () => {
      const sale = await cashSale('12345', '12350');
      const [payment] = await db
        .select()
        .from(payments)
        .innerJoin(orders, eq(orders.id, payments.orderId))
        .where(eq(orders.number, sale.number));
      const paymentId = payment!.payments.id;
      const refund = (amount: string) =>
        http()
          .post(`/orders/${sale.number}/refunds`)
          .set('Authorization', `Bearer ${owner}`)
          .set('Idempotency-Key', randomUUID())
          .send({
            paymentId,
            amount,
            reason: 'compensation',
            note: 'Rounding test',
          });

      // A cash refund of 24 pays out nothing.
      expect((await refund('24').expect(409)).body.code).toBe(
        'cash_rounds_to_zero',
      );

      // Leave the drawer 10 above the amount asked: the payout (6200) is more.
      const now = await summary();
      const target = 6190n;
      const out = BigInt(now.expectedCash) - target;
      await as(owner)
        .post(`/pos/shifts/${(await currentShift()).id}/operations`, {})
        .set('Idempotency-Key', randomUUID())
        .send({ kind: 'cash_out', amount: out.toString(), reason: 'Bank' })
        .expect(201);
      const insufficient = await refund('6176').expect(409);
      expect(insufficient.body).toMatchObject({
        code: 'insufficient_cash',
        expectedCash: '6190',
      });

      const before = await summary();
      const { body } = await refund('6173').expect(201);
      expect(body).toMatchObject({
        amount: '6173',
        cashRounding: '-23',
        paymentMethod: 'pos_cash',
      });
      const after = await summary();
      expect(after.cashRefundsRounding).toBe(
        (BigInt(before.cashRefundsRounding) - 23n).toString(),
      );
      expect(BigInt(before.expectedCash) - BigInt(after.expectedCash)).toBe(
        6150n,
      );
      const [row] = await db
        .select()
        .from(refunds)
        .where(eq(refunds.id, body.id));
      expect(row!.cashRounding).toBe(-23n);
    });

    it('keeps the seed invariants about cash on its own data', async () => {
      const wanted = [
        'pos_payments_have_cash_operation',
        'pos_refunds_have_cash_operation',
        'closed_shift_expected_cash_adds_up',
        'shift_expected_cash_never_negative',
        'cash_rounding_matches_shift_step',
      ];
      for (const invariant of INVARIANTS.filter((i) =>
        wanted.includes(i.name),
      )) {
        const { rows } = await db.execute(
          sql`select v.* from (${invariant.query}) v`,
        );
        expect(rows, invariant.name).toEqual([]);
      }
      expect(await db.select().from(cashShifts)).not.toHaveLength(0);
    });
  });
});
