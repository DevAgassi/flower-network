// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
// The Checkbox provider runs against a local fake of the Checkbox HTTP API
// (fake-checkbox-server.ts). It owns the network's one online fiscal shift
// while it runs, so this spec runs alone (vitest.config.e2e.ts).
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { App } from 'supertest/types.js';
import { v7 as uuidv7 } from 'uuid';
import { AppModule } from '../src/app.module.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { CheckboxClient } from '../src/fiscal/checkbox/checkbox-client.js';
import { CheckboxFiscalProvider } from '../src/fiscal/checkbox/checkbox.provider.js';
import {
  FISCAL_PROVIDER,
  ONLINE_QUEUE,
} from '../src/fiscal/fiscal-provider.js';
import { FiscalRegistrar } from '../src/fiscal/fiscal-registrar.service.js';
import {
  fiscalDocuments,
  fiscalOnlineShifts,
} from '../src/fiscal/fiscal.schema.js';
import { settings } from '../src/settings/settings.schema.js';
import { FakeCheckboxServer } from './fake-checkbox-server.js';
import { FiscalWorld, type OnlineOrder } from './fiscal-helpers.js';

const STORE_LICENSE = 'LICENSE-STORE-0001';
const ONLINE_LICENSE = 'LICENSE-ONLINE-0001';

describe('Checkbox fiscal provider (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let world: FiscalWorld;
  let registrar: FiscalRegistrar;
  let STORE: string;
  let NO_REGISTER_STORE: string;
  const fake = new FakeCheckboxServer();
  /** Online shifts made from here on are this run's. */
  const startMark = uuidv7();

  beforeAll(async () => {
    await fake.listen();
    fake.addRegister({
      licenseKey: STORE_LICENSE,
      login: 'cashier',
      password: 'cashier-password',
    });
    fake.addRegister({ licenseKey: ONLINE_LICENSE, pinCode: '123456' });

    // Filled once the stores exist; the provider and the client read them lazily.
    const registers: ConstructorParameters<
      typeof CheckboxClient
    >[0]['registers'] = {
      online: { licenseKey: ONLINE_LICENSE, pinCode: '123456' },
    };
    const covered = new Set(['online']);
    const provider = new CheckboxFiscalProvider(
      new CheckboxClient({ baseUrl: fake.url, registers }),
      { registers: covered, taxCodes: [], budgetMs: 3_000, pollMs: 20 },
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FISCAL_PROVIDER)
      .useValue(provider)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    world = new FiscalWorld(app, db);
    registrar = app.get(FiscalRegistrar);
    STORE = await world.store('checkbox');
    NO_REGISTER_STORE = await world.store('no register');
    registers[STORE] = {
      licenseKey: STORE_LICENSE,
      login: 'cashier',
      password: 'cashier-password',
    };
    covered.add(STORE);
    await world.staff('owner', 'owner');
    // The network has one online register: start from no open shift. The
    // shift belongs to another provider (stub), so it is closed in place.
    await db
      .update(fiscalOnlineShifts)
      .set({ closedAt: sql`now()` })
      .where(isNull(fiscalOnlineShifts.closedAt));
  });

  afterAll(async () => {
    if (app) {
      await world.cleanup();
      const shifts = (
        await db
          .select({ id: fiscalOnlineShifts.id })
          .from(fiscalOnlineShifts)
          .where(gt(fiscalOnlineShifts.id, startMark))
      ).map((s) => s.id);
      if (shifts.length) {
        await db
          .delete(fiscalDocuments)
          .where(inArray(fiscalDocuments.onlineShiftId, shifts));
        await db
          .delete(fiscalOnlineShifts)
          .where(inArray(fiscalOnlineShifts.id, shifts));
      }
      await app.close();
    }
    await fake.close();
  });

  afterEach(() => fake.reset());

  const counterQueue = (locationId: string) => ({
    register: 'counter' as const,
    locationId,
  });

  /** Makes the pending documents of a shift due now (skips the retry backoff). */
  const makeDue = (shiftId: string) =>
    db
      .update(fiscalDocuments)
      .set({ nextAttemptAt: sql`now() - interval '1 second'` })
      .where(
        and(
          eq(fiscalDocuments.cashShiftId, shiftId),
          eq(fiscalDocuments.state, 'pending'),
        ),
      );

  /** Drives the store's queue (the relay helps) until nothing of the shift is pending. */
  const drain = (shiftId: string, locationId: string) =>
    vi.waitFor(
      async () => {
        await makeDue(shiftId);
        await registrar.processQueue(counterQueue(locationId));
        const docs = await world.documentsOf(shiftId);
        expect(docs.filter((d) => d.state === 'pending')).toEqual([]);
      },
      { timeout: 20_000, interval: 100 },
    );

  const drainOnline = () =>
    vi.waitFor(
      async () => {
        await db
          .update(fiscalDocuments)
          .set({ nextAttemptAt: sql`now() - interval '1 second'` })
          .where(
            and(
              eq(fiscalDocuments.register, 'online'),
              eq(fiscalDocuments.state, 'pending'),
            ),
          );
        await registrar.processQueue(ONLINE_QUEUE);
        const pending = await db
          .select({ id: fiscalDocuments.id })
          .from(fiscalDocuments)
          .where(
            and(
              eq(fiscalDocuments.register, 'online'),
              eq(fiscalDocuments.state, 'pending'),
            ),
          );
        expect(pending).toEqual([]);
      },
      { timeout: 20_000, interval: 100 },
    );

  /** Waits until the first pending document of the shift has failed once. */
  const waitForAttempt = (shiftId: string, kind: string) =>
    vi.waitFor(
      async () => {
        const doc = (await world.documentsOf(shiftId)).find(
          (d) => d.kind === kind,
        );
        expect(doc?.attempts).toBeGreaterThanOrEqual(1);
      },
      { timeout: 20_000, interval: 100 },
    );

  const openShift = async (openingCash = '0') => {
    const { body } = await world
      .openShift('owner', STORE, openingCash)
      .expect(201);
    return body.id as string;
  };

  const sellCash = async (price: string) => {
    const flower = await world.variant(STORE, price);
    const { body } = await world
      .sell('owner', STORE, [{ variantId: flower.id, qty: 1 }], price)
      .expect(201);
    return body.number as string;
  };

  const kindsOf = async (shiftId: string) =>
    (await world.documentsOf(shiftId)).map((d) => d.kind);

  const docOf = async (shiftId: string, kind: string) =>
    (await world.documentsOf(shiftId)).find((d) => d.kind === kind)!;

  const storeReceipts = () => fake.receiptsOf(STORE_LICENSE);
  const storeShifts = () => fake.shiftsOf(STORE_LICENSE);

  /** The shifts and receipts of the register before a test; its own are the difference. */
  const baseline = () => ({
    shifts: storeShifts().length,
    receipts: storeReceipts().length,
  });

  describe('counter', () => {
    it('registers a whole shift in order with the Checkbox fiscal codes', async () => {
      const before = baseline();
      const flowerA = await world.variant(STORE, '3000');
      const flowerB = await world.variant(STORE, '1500');
      const flowerC = await world.variant(STORE, '5000');
      const shiftId = await openShift('5000');

      const { body: cash } = await world
        .sell(
          'owner',
          STORE,
          [
            { variantId: flowerA.id, qty: 2 },
            { variantId: flowerB.id, qty: 1 },
          ],
          '7500',
          'pos_cash',
        )
        .expect(201);
      await world
        .sell(
          'owner',
          STORE,
          [{ variantId: flowerC.id, qty: 1 }],
          '5000',
          'pos_card',
        )
        .expect(201);

      // Cash refund of one returned piece of the first line.
      const { body: order } = await world
        .as('owner')
        .get(`/orders/${cash.number}`)
        .expect(200);
      const { body: ret } = await world
        .as('owner')
        .post('/returns', {
          orderNumber: cash.number,
          reason: 'quality',
          items: [
            {
              orderItemId: order.items[0].id,
              qty: 1,
              decision: 'not_returned',
            },
          ],
        })
        .expect(201);
      await world.as('owner').post(`/returns/${ret.id}/receive`).expect(200);
      const { body: payments } = await world
        .as('owner')
        .get(`/orders/${cash.number}/payments`)
        .expect(200);
      await world
        .refund('owner', cash.number, {
          paymentId: payments.items[0].id,
          amount: '3000',
          reason: 'return',
          returnId: ret.id,
        })
        .expect(201);

      await world
        .cashOperation('owner', shiftId, { kind: 'cash_out', amount: '300' })
        .expect(201);
      await world.closeShift('owner', shiftId, '0').expect(200);

      expect(await kindsOf(shiftId)).toEqual([
        'shift_open',
        'sale',
        'sale',
        'return',
        'cash_out',
        'shift_close',
      ]);
      await drain(shiftId, STORE);

      const docs = await world.documentsOf(shiftId);
      for (const doc of docs) {
        expect(doc).toMatchObject({
          state: 'registered',
          provider: 'checkbox',
        });
        expect(doc.fiscalNumber).toBeTruthy();
        expect(doc.providerRef).toBeTruthy();
      }
      const [open, cashSale, cardSale, back, cashOut, close] = docs;

      // One Checkbox shift, closed with a Z-report that gave the number.
      const shifts = storeShifts().slice(before.shifts);
      expect(shifts).toHaveLength(1);
      expect(shifts[0]).toMatchObject({
        id: open!.id,
        status: 'CLOSED',
      });
      expect(open).toMatchObject({
        providerRef: open!.id,
        fiscalNumber: String(shifts[0]!.serial),
        receiptUrl: null,
      });
      expect(close).toMatchObject({
        fiscalNumber: shifts[0]!.zReportFiscalCode,
        providerRef: shifts[0]!.id,
      });

      // Receipts carry the fake's fiscal code and the tax service link.
      for (const doc of [cashSale, cardSale, back, cashOut]) {
        expect(doc!.providerRef).toBe(doc!.id);
        expect(doc!.fiscalNumber).toBe(`FN-${doc!.id}`);
      }
      for (const doc of [cashSale, cardSale, back]) {
        expect(doc!.receiptUrl).toBe(`https://tax.example/${doc!.id}`);
      }

      const receipts = new Map(
        storeReceipts()
          .slice(before.receipts)
          .map((r) => [r.id, r]),
      );
      // Opening cash in, three receipts and cash out.
      expect(receipts.size).toBe(5);
      expect(
        [...receipts.values()]
          .filter((r) => r.kind === 'service')
          .map((r) => (r.body.payment as { value: number }).value)
          .sort((a, b) => a - b),
      ).toEqual([-300, 5000]);
      expect(receipts.get(cashSale!.id)!.body.payments).toEqual([
        { type: 'CASH', value: 7500 },
      ]);
      expect(receipts.get(cardSale!.id)!.body.payments).toEqual([
        { type: 'CASHLESS', value: 5000, label: expect.any(String) },
      ]);
      // The refund points at the sale it returns, in Checkbox's ids.
      expect(receipts.get(back!.id)!.body.related_receipt_id).toBe(
        cashSale!.id,
      );
      expect(receipts.get(back!.id)!.status).toBe('DONE');
    });

    it('records no documents for a store without a register', async () => {
      const flower = await world.variant(NO_REGISTER_STORE, '2000');
      const { body: shift } = await world
        .openShift('owner', NO_REGISTER_STORE, '1000')
        .expect(201);
      await world
        .sell(
          'owner',
          NO_REGISTER_STORE,
          [{ variantId: flower.id, qty: 1 }],
          '2000',
        )
        .expect(201);
      await world
        .cashOperation('owner', shift.id, { kind: 'cash_in', amount: '100' })
        .expect(201);
      await world.closeShift('owner', shift.id, '3100').expect(200);
      expect(await world.documentsOf(shift.id)).toEqual([]);
    });

    it('signs in again when Checkbox refuses the token', async () => {
      const before = baseline();
      const shiftId = await openShift();
      await drain(shiftId, STORE);
      fake.expireTokens();
      await sellCash('1200');
      await drain(shiftId, STORE);
      expect(await kindsOf(shiftId)).toEqual(['shift_open', 'sale']);
      expect(storeReceipts().length - before.receipts).toBe(1);
      await world.closeShift('owner', shiftId, '1200').expect(200);
      await drain(shiftId, STORE);
    });
  });

  describe('cash rounding (POS-07)', () => {
    /** Runs `fn` with the network's cash rounding step set, then puts it back. */
    const withStep = async (step: number | null, fn: () => Promise<void>) => {
      const before = (await world.http().get('/settings').expect(200)).body
        .cashRoundingStep as number | null;
      await world
        .as('owner')
        .patch('/settings', { cashRoundingStep: step })
        .expect(200);
      try {
        await fn();
      } finally {
        // Straight to the table: a PATCH would leave this run's owner in
        // `settings.updated_by` and block the cleanup of its user.
        await db
          .update(settings)
          .set({ cashRoundingStep: before, updatedBy: null });
      }
    };

    it('sends ROUND_50 and the rounded cash payment, nothing for a card', async () => {
      await withStep(50, async () => {
        const before = baseline();
        const shiftId = await openShift();
        const flowerA = await world.variant(STORE, '12345');
        const flowerB = await world.variant(STORE, '12345');
        await world
          .sell(
            'owner',
            STORE,
            [{ variantId: flowerA.id, qty: 1 }],
            '12345',
            'pos_cash',
            '12350',
          )
          .expect(201);
        await world
          .sell(
            'owner',
            STORE,
            [{ variantId: flowerB.id, qty: 1 }],
            '12345',
            'pos_card',
          )
          .expect(201);
        await world.closeShift('owner', shiftId, '12350').expect(200);
        await drain(shiftId, STORE);

        const docs = await world.documentsOf(shiftId);
        const [cashDoc, cardDoc] = docs.filter((d) => d.kind === 'sale');
        expect(cashDoc).toMatchObject({
          state: 'registered',
          amount: 12345n,
          cashRounding: 5n,
        });
        expect(cardDoc).toMatchObject({
          state: 'registered',
          cashRounding: 0n,
        });
        const receipts = new Map(storeReceipts().map((r) => [r.id, r]));
        expect(receipts.get(cashDoc!.id)!.body).toMatchObject({
          rounding_mode: 'ROUND_50',
          payments: [{ type: 'CASH', value: 12350 }],
        });
        const card = receipts.get(cardDoc!.id)!.body;
        expect(card).not.toHaveProperty('rounding_mode');
        expect(card.payments).toEqual([
          { type: 'CASHLESS', value: 12345, label: 'Картка' },
        ]);
        expect(storeReceipts().length - before.receipts).toBe(2);
      });
    });

    it('refuses to open a shift with a step Checkbox has no mode for', async () => {
      await withStep(25, async () => {
        const before = baseline();
        const { body } = await world.openShift('owner', STORE).expect(409);
        expect(body.code).toBe('cash_rounding_unsupported');
        expect(storeShifts().length).toBe(before.shifts);
      });
      // A step Checkbox has (10) opens.
      await withStep(10, async () => {
        const shiftId = await openShift();
        await world.closeShift('owner', shiftId, '0').expect(200);
        await drain(shiftId, STORE);
      });
    });
  });

  describe('lost answers', () => {
    it('never creates a second receipt when the answer of a sale is lost', async () => {
      const before = baseline();
      const shiftId = await openShift();
      await drain(shiftId, STORE);

      fake.loseNext('sell');
      await sellCash('2500');
      await waitForAttempt(shiftId, 'sale');
      const pending = await docOf(shiftId, 'sale');
      expect(pending).toMatchObject({ state: 'pending' });
      expect(pending.lastError).toMatch(/Checkbox is unreachable/);
      // The receipt exists at Checkbox already.
      expect(storeReceipts().length - before.receipts).toBe(1);

      await drain(shiftId, STORE);
      const sale = await docOf(shiftId, 'sale');
      expect(sale).toMatchObject({
        state: 'registered',
        fiscalNumber: `FN-${sale.id}`,
      });
      expect(storeReceipts().length - before.receipts).toBe(1);
      await world.closeShift('owner', shiftId, '2500').expect(200);
      await drain(shiftId, STORE);
    });

    it('never creates a second shift when the answer of the open is lost', async () => {
      const before = baseline();
      fake.loseNext('openShift');
      const shiftId = await openShift();
      await waitForAttempt(shiftId, 'shift_open');
      expect(storeShifts().length - before.shifts).toBe(1);

      await drain(shiftId, STORE);
      const open = await docOf(shiftId, 'shift_open');
      expect(open.state).toBe('registered');
      expect(storeShifts().length - before.shifts).toBe(1);
      expect(storeShifts().at(-1)!.id).toBe(open.id);
      await world.closeShift('owner', shiftId, '0').expect(200);
      await drain(shiftId, STORE);
    });
  });

  describe('Checkbox closes the shift by itself', () => {
    it('opens a continuation shift for the next receipt and closes it with the cash shift', async () => {
      const before = baseline();
      const shiftId = await openShift();
      await sellCash('1000');
      await drain(shiftId, STORE);
      expect(storeShifts().length - before.shifts).toBe(1);

      fake.autoClose(STORE_LICENSE);
      await sellCash('1100');
      await drain(shiftId, STORE);

      const shifts = storeShifts().slice(before.shifts);
      expect(shifts).toHaveLength(2);
      expect(shifts[0]).toMatchObject({ status: 'CLOSED' });
      expect(shifts[1]).toMatchObject({ status: 'OPENED' });
      const sales = (await world.documentsOf(shiftId)).filter(
        (d) => d.kind === 'sale',
      );
      expect(sales.map((d) => d.state)).toEqual(['registered', 'registered']);
      expect(
        storeReceipts()
          .filter((r) => r.id === sales[1]!.id)
          .map((r) => r.shiftId),
      ).toEqual([shifts[1]!.id]);

      await world.closeShift('owner', shiftId, '2100').expect(200);
      await drain(shiftId, STORE);
      const close = await docOf(shiftId, 'shift_close');
      expect(close).toMatchObject({
        state: 'registered',
        providerRef: shifts[1]!.id,
        fiscalNumber: storeShifts().at(-1)!.zReportFiscalCode,
      });
      expect(storeShifts().at(-1)!.status).toBe('CLOSED');
    });
  });

  describe('refusals and outages', () => {
    it('fails only the receipt that Checkbox marks ERROR, and the queue goes on', async () => {
      const shiftId = await openShift();
      await drain(shiftId, STORE);

      fake.receiptOutcome = 'error';
      await sellCash('1300');
      await drain(shiftId, STORE);
      const failed = await docOf(shiftId, 'sale');
      expect(failed.state).toBe('failed');
      expect(failed.lastError).toMatch(/could not fiscalize/);

      fake.receiptOutcome = 'done';
      await world
        .cashOperation('owner', shiftId, { kind: 'cash_in', amount: '100' })
        .expect(201);
      await world.closeShift('owner', shiftId, '100').expect(200);
      await drain(shiftId, STORE);
      const docs = await world.documentsOf(shiftId);
      expect(docs.map((d) => [d.kind, d.state])).toEqual([
        ['shift_open', 'registered'],
        ['sale', 'failed'],
        ['cash_in', 'registered'],
        ['shift_close', 'registered'],
      ]);
    });

    it('fails only the receipt that Checkbox answers 422, without personal data', async () => {
      const shiftId = await openShift();
      await drain(shiftId, STORE);

      fake.failNext('sell', 422, {
        message: 'Validation error',
        detail: [
          {
            loc: ['body', 'goods', 0, 'good', 'price'],
            msg: 'ensure this value is greater than 0',
            type: 'value_error',
            input: 'Secret Buyer +380501234567',
          },
        ],
      });
      await sellCash('1400');
      await drain(shiftId, STORE);
      const failed = await docOf(shiftId, 'sale');
      expect(failed.state).toBe('failed');
      expect(failed.lastError).toContain('body.goods.0.good.price');
      expect(failed.lastError).not.toContain('Secret Buyer');

      await world.closeShift('owner', shiftId, '0').expect(200);
      await drain(shiftId, STORE);
      expect((await docOf(shiftId, 'shift_close')).state).toBe('registered');
    });

    it('keeps the document pending on a 502 and registers it once Checkbox answers', async () => {
      const before = baseline();
      const shiftId = await openShift();
      await drain(shiftId, STORE);

      fake.failNext('sell', 502, { message: 'Bad gateway' });
      await sellCash('1500');
      await waitForAttempt(shiftId, 'sale');
      const waiting = await docOf(shiftId, 'sale');
      expect(waiting.state).toBe('pending');
      expect(waiting.lastError).toContain('502');
      expect(storeReceipts().length - before.receipts).toBe(0);

      await drain(shiftId, STORE);
      expect((await docOf(shiftId, 'sale')).state).toBe('registered');
      expect(storeReceipts().length - before.receipts).toBe(1);
      await world.closeShift('owner', shiftId, '1500').expect(200);
      await drain(shiftId, STORE);
    });
  });

  describe('online register', () => {
    const cancelAndRefund = async (order: OnlineOrder, amount: string) => {
      await world
        .as('owner')
        .post(`/orders/${order.number}/cancel`)
        .expect(200);
      const payment = await world.paymentOf(order.orderId);
      await world
        .refund('owner', order.number, {
          paymentId: payment.id,
          amount,
          reason: 'order_cancelled',
        })
        .expect(201);
    };

    it('registers an online payment and its refund on the online register', async () => {
      const order = await world.onlineOrder(STORE, { price: '2000', qty: 2 });
      await cancelAndRefund(order, '4000');
      await drainOnline();

      const docs = await world.receiptsOf(order.orderId);
      expect(docs.map((d) => [d.kind, d.state, d.provider])).toEqual([
        ['sale', 'registered', 'checkbox'],
        ['return', 'registered', 'checkbox'],
      ]);
      const [sale, back] = docs;
      expect(sale).toMatchObject({
        fiscalNumber: `FN-${sale!.id}`,
        receiptUrl: `https://tax.example/${sale!.id}`,
      });
      expect(back).toMatchObject({
        fiscalNumber: `FN-${back!.id}`,
        receiptUrl: `https://tax.example/${back!.id}`,
        relatedDocumentId: sale!.id,
      });

      const receipts = new Map(
        fake.receiptsOf(ONLINE_LICENSE).map((r) => [r.id, r]),
      );
      const sold = receipts.get(sale!.id)!;
      expect(sold.body.payments).toEqual([
        { type: 'CASHLESS', value: 4000, label: 'Інтернет еквайринг' },
      ]);
      expect(sold.body.cashier_name).toBeUndefined();
      expect(receipts.get(back!.id)!.body.related_receipt_id).toBe(sale!.id);
      // Nothing of the online register reached the store's Checkbox register.
      expect(storeReceipts().find((r) => r.id === sale!.id)).toBeUndefined();
    });

    it('closes the online shift with a Z-report', async () => {
      const closed = await world.closeOnlineShift();
      expect(closed).not.toBeNull();
      await drainOnline();
      const [row] = await db
        .select()
        .from(fiscalDocuments)
        .where(eq(fiscalDocuments.id, closed!))
        .orderBy(asc(fiscalDocuments.seq));
      expect(row).toMatchObject({ kind: 'shift_close', state: 'registered' });
      const shifts = fake.shiftsOf(ONLINE_LICENSE);
      expect(shifts.at(-1)).toMatchObject({ status: 'CLOSED' });
      expect(row!.fiscalNumber).toBe(shifts.at(-1)!.zReportFiscalCode);
    });
  });
});
