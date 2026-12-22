// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
// Replaces the provider registry and owns the network's one online fiscal
// shift while it runs, so this spec runs alone (vitest.config.e2e.ts).
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Outbox } from '@nestjs/outbox';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import type { App } from 'supertest/types.js';
import { v7 as uuidv7 } from 'uuid';
import { AppModule } from '../src/app.module.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { FiscalDocuments } from '../src/fiscal/fiscal-documents.service.js';
import {
  FISCAL_DOCUMENT_RECORDED_TOPIC,
  type FiscalDocumentInput,
  type FiscalProvider,
  type FiscalRegistration,
  ONLINE_QUEUE,
} from '../src/fiscal/fiscal-provider.js';
import { FiscalProviders } from '../src/fiscal/fiscal-providers.js';
import { FiscalRegistrar } from '../src/fiscal/fiscal-registrar.service.js';
import {
  fiscalDocuments,
  fiscalOnlineShifts,
} from '../src/fiscal/fiscal.schema.js';
import { OnlineShiftCloser } from '../src/fiscal/online-shift-closer.service.js';
import { permissionsOf } from '../src/identity/permissions.js';
import { orders } from '../src/orders/orders.schema.js';
import { notifications } from '../src/notifications/notifications.schema.js';
import { PaymentProviders } from '../src/payments/payment-providers.js';
import { PaymentsService } from '../src/payments/payments.service.js';
import { FiscalWorld, type OnlineOrder } from './fiscal-helpers.js';

/** A provider the test steers: it records every call and may fail. */
class ScriptedProvider implements FiscalProvider {
  readonly calls: FiscalDocumentInput[] = [];
  script: (document: FiscalDocumentInput) => Promise<void> | void = () =>
    undefined;

  constructor(readonly name: string) {}

  covers(): boolean {
    return true;
  }

  supportsCashRoundingStep(): boolean {
    return true;
  }

  async register(document: FiscalDocumentInput): Promise<FiscalRegistration> {
    this.calls.push(document);
    await this.script(document);
    return {
      fiscalNumber: `TEST-${document.documentId}`,
      providerRef: document.documentId,
      receiptUrl: null,
    };
  }
}

const provider = new ScriptedProvider('stub');
const other = new ScriptedProvider('other');

/** Stands in for `FiscalProviders`: the test switches the provider on and off. */
const control: {
  active: FiscalProvider | null;
  current(): FiscalProvider | null;
  get(name: string): FiscalProvider | null;
} = {
  active: null,
  current() {
    return this.active;
  },
  // Registered documents keep the provider of their shift, whatever the
  // config says now (and the relay may register while a test flips it).
  get(name: string) {
    return [provider, other].find((p) => p.name === name) ?? null;
  },
};

const sum = (lines: { amount: string }[]) =>
  lines.reduce((total, line) => total + BigInt(line.amount), 0n);

describe('Online fiscal register (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let world: FiscalWorld;
  let registrar: FiscalRegistrar;
  let documents: FiscalDocuments;
  let STORE: string;
  let OTHER_STORE: string;
  let ownerId: string;
  /** Online shifts made from here on are this run's. */
  const startMark = uuidv7();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(FiscalProviders)
      .useValue(control)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    world = new FiscalWorld(app, db);
    registrar = app.get(FiscalRegistrar);
    documents = app.get(FiscalDocuments);
    control.active = provider;
    STORE = await world.store('online');
    OTHER_STORE = await world.store('other');
    ownerId = await world.staff('owner', 'owner');
    await world.staff('admin', 'admin');
    await world.staff('florist', 'florist', [STORE]);
    await world.staff('courier', 'courier', [STORE]);
    // The network has one online register: start from no open shift.
    await world.closeOnlineShift();
  });

  afterAll(async () => {
    control.active = null;
    if (!app) return;
    await world.cleanup();
    // The shifts of this run (their receipts went with the orders).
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
  });

  beforeEach(() => {
    provider.calls.length = 0;
    provider.script = () => undefined;
    control.active = provider;
  });

  afterEach(() => vi.restoreAllMocks());

  const fake = () => app.get(PaymentProviders).get('fake')!;

  const openShift = async () => {
    const [shift] = await db
      .select()
      .from(fiscalOnlineShifts)
      .where(sql`${fiscalOnlineShifts.closedAt} is null`);
    return shift;
  };

  const shiftDocuments = (shiftId: string) =>
    db
      .select()
      .from(fiscalDocuments)
      .where(eq(fiscalDocuments.onlineShiftId, shiftId))
      .orderBy(asc(fiscalDocuments.seq));

  /** Registers the online queue until nothing is pending (the relay also drives it). */
  const drainOnline = () =>
    vi.waitFor(
      async () => {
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
      { timeout: 20_000, interval: 200 },
    );

  const cancel = (order: OnlineOrder) =>
    world.as('owner').post(`/orders/${order.number}/cancel`).expect(200);

  /** A paid order cancelled and refunded in full. */
  const refundInFull = async (
    order: OnlineOrder,
    amount: string,
    status = 201,
  ) => {
    const payment = await world.paymentOf(order.orderId);
    return world
      .refund('owner', order.number, {
        paymentId: payment.id,
        amount,
        reason: 'order_cancelled',
      })
      .expect(status);
  };

  describe('sale', () => {
    it('records one online sale for a completed payment, on a shift opened with it', async () => {
      const order = await world.onlineOrder(STORE, { price: '2000', qty: 2 });
      const docs = await world.receiptsOf(order.orderId);
      expect(docs).toHaveLength(1);
      const sale = docs[0]!;
      expect(sale).toMatchObject({
        register: 'online',
        kind: 'sale',
        method: 'card',
        amount: 4000n,
        locationId: STORE,
        cashShiftId: null,
        userId: null,
        paymentId: order.paymentId,
        relatedDocumentId: null,
      });
      expect(sale.payload.paymentProvider).toBe('fake');
      expect(sale.payload.paymentRef).toBe(`fake_${order.paymentId}`);
      expect(sum(sale.payload.lines!)).toBe(4000n);

      const shift = (await openShift())!;
      expect(sale.onlineShiftId).toBe(shift.id);
      const inShift = await shiftDocuments(shift.id);
      expect(inShift.map((d) => d.kind)).toEqual(['shift_open', 'sale']);
      expect(inShift[0]).toMatchObject({
        register: 'online',
        locationId: null,
        userId: null,
      });
      expect(inShift[0]!.seq).toBeLessThan(sale.seq);
    });

    it('records nothing new for a repeated settle', async () => {
      const order = await world.onlineOrder(STORE);
      await app.get(PaymentsService).settle(order.paymentId!, {
        status: 'completed',
        providerRef: 'again',
      });
      expect(await world.receiptsOf(order.orderId)).toHaveLength(1);
    });

    it('records nothing for a failed payment, and a sale when it completes late', async () => {
      vi.spyOn(fake(), 'createPayment').mockResolvedValueOnce({
        status: 'failed',
        providerRef: null,
        reason: 'declined',
      });
      const order = await world.onlineOrder(STORE);
      expect(await world.receiptsOf(order.orderId)).toEqual([]);

      await app.get(PaymentsService).settle(order.paymentId!, {
        status: 'completed',
        providerRef: 'late',
      });
      const docs = await world.receiptsOf(order.orderId);
      expect(docs.map((d) => d.kind)).toEqual(['sale']);
      expect(docs[0]!.paymentId).toBe(order.paymentId);
    });

    it('records a sale for the late payment of a cancelled order, and a return for its refund', async () => {
      vi.spyOn(fake(), 'createPayment').mockResolvedValueOnce({
        status: 'pending',
        providerRef: 'lp-1',
        redirectUrl: 'https://pay.example.com/1',
      });
      const order = await world.onlineOrder(STORE);
      await cancel(order);
      await app.get(PaymentsService).settle(order.paymentId!, {
        status: 'completed',
        providerRef: 'lp-1',
      });
      const [sale] = await world.receiptsOf(order.orderId);
      expect(sale).toMatchObject({ kind: 'sale', amount: 2000n });

      await refundInFull(order, '2000');
      const docs = await world.receiptsOf(order.orderId);
      expect(docs.map((d) => d.kind)).toEqual(['sale', 'return']);
      expect(docs[1]!.relatedDocumentId).toBe(sale!.id);
    });

    it('leaves the counter as it was', async () => {
      const shiftOwner = await world.store('counter');
      const flower = await world.variant(shiftOwner, '1500');
      const { body: shift } = await world
        .openShift('owner', shiftOwner, '1000')
        .expect(201);
      await world
        .sell('owner', shiftOwner, [{ variantId: flower.id, qty: 1 }], '1500')
        .expect(201);
      const docs = await world.documentsOf(shift.id);
      expect(docs.map((d) => [d.kind, d.register])).toEqual([
        ['shift_open', 'counter'],
        ['sale', 'counter'],
      ]);
      expect(docs.every((d) => d.onlineShiftId === null)).toBe(true);
      expect(docs.every((d) => d.cashShiftId === shift.id)).toBe(true);
      await world.closeShift('owner', shift.id, '2500').expect(200);
    });
  });

  describe('return', () => {
    it('records a return pointing at the sale when the refund completes', async () => {
      const order = await world.onlineOrder(STORE, { price: '2000' });
      await cancel(order);
      await refundInFull(order, '2000');
      const docs = await world.receiptsOf(order.orderId);
      expect(docs.map((d) => d.kind)).toEqual(['sale', 'return']);
      const [sale, back] = docs;
      expect(back).toMatchObject({
        register: 'online',
        method: 'card',
        amount: 2000n,
        relatedDocumentId: sale!.id,
        locationId: STORE,
        // The provider answered at once: nobody resolved it.
        userId: null,
        onlineShiftId: sale!.onlineShiftId,
      });
      expect(back!.refundId).not.toBeNull();
      expect(back!.payload.paymentRef).toMatch(/^fake-refund-/);
      expect(sum(back!.payload.lines!)).toBe(2000n);
    });

    it('lists only the returned pieces for a refund for a return', async () => {
      const order = await world.onlineOrder(STORE, { price: '1000', qty: 2 });
      for (const event of ['start_assembly', 'mark_ready', 'complete']) {
        await world
          .as('owner')
          .post(`/orders/${order.number}/transitions`, { event })
          .expect(200);
      }
      const { body: ret } = await world
        .as('owner')
        .post('/returns', {
          orderNumber: order.number,
          reason: 'quality',
          items: [
            {
              orderItemId: order.orderItemId,
              qty: 1,
              decision: 'not_returned',
            },
          ],
        })
        .expect(201);
      await world.as('owner').post(`/returns/${ret.id}/receive`).expect(200);
      const payment = await world.paymentOf(order.orderId);
      await world
        .refund('owner', order.number, {
          paymentId: payment.id,
          amount: '1000',
          reason: 'return',
          returnId: ret.id,
        })
        .expect(201);
      const back = (await world.receiptsOf(order.orderId)).find(
        (d) => d.kind === 'return',
      )!;
      expect(back.amount).toBe(1000n);
      expect(back.payload.lines).toHaveLength(1);
      expect(back.payload.lines![0]).toMatchObject({
        kind: 'item',
        quantity: 1,
        amount: '1000',
      });
    });

    it('records the return only when a pending refund is resolved as completed', async () => {
      const order = await world.onlineOrder(STORE);
      await cancel(order);
      vi.spyOn(fake(), 'refund').mockRejectedValueOnce(new Error('timeout'));
      const unknown = await refundInFull(order, '2000', 502);
      const refundId = unknown.body.refundId as string;
      expect(
        (await world.receiptsOf(order.orderId)).map((d) => d.kind),
      ).toEqual(['sale']);

      await world
        .as('owner')
        .post(`/refunds/${refundId}/resolve`, {
          outcome: 'completed',
          note: 'Seen in the cabinet',
          providerRef: 'lp-77',
        })
        .expect(200);
      const docs = await world.receiptsOf(order.orderId);
      expect(docs.map((d) => d.kind)).toEqual(['sale', 'return']);
      expect(docs[1]).toMatchObject({
        refundId,
        userId: ownerId,
        relatedDocumentId: docs[0]!.id,
      });
      expect(docs[1]!.payload.paymentRef).toBe('lp-77');
    });

    it('records nothing for a refund the provider refuses or a person resolves as failed', async () => {
      const refused = await world.onlineOrder(STORE);
      await cancel(refused);
      vi.spyOn(fake(), 'refund').mockResolvedValueOnce({
        status: 'failed',
        reason: 'Card closed',
      });
      await refundInFull(refused, '2000');
      expect(
        (await world.receiptsOf(refused.orderId)).map((d) => d.kind),
      ).toEqual(['sale']);

      const unknown = await world.onlineOrder(STORE);
      await cancel(unknown);
      vi.spyOn(fake(), 'refund').mockRejectedValueOnce(new Error('timeout'));
      const pending = await refundInFull(unknown, '2000', 502);
      await world
        .as('owner')
        .post(`/refunds/${pending.body.refundId}/resolve`, {
          outcome: 'failed',
          note: 'Not in the cabinet',
        })
        .expect(200);
      expect(
        (await world.receiptsOf(unknown.orderId)).map((d) => d.kind),
      ).toEqual(['sale']);
    });

    it('points a return of a payment completed before fiscalization at no sale', async () => {
      control.active = null;
      const order = await world.onlineOrder(STORE);
      expect(await world.receiptsOf(order.orderId)).toEqual([]);
      control.active = provider;
      await cancel(order);
      await refundInFull(order, '2000');
      const docs = await world.receiptsOf(order.orderId);
      expect(docs.map((d) => d.kind)).toEqual(['return']);
      expect(docs[0]!.relatedDocumentId).toBeNull();
    });
  });

  describe('fiscalization off', () => {
    it('lets payments and refunds work and records nothing', async () => {
      control.active = null;
      const order = await world.onlineOrder(STORE);
      await cancel(order);
      await refundInFull(order, '2000');
      expect(await world.receiptsOf(order.orderId)).toEqual([]);
    });
  });

  describe('the online shift', () => {
    it('closes a stale shift with the next receipt and opens a new one', async () => {
      await world.onlineOrder(STORE);
      const old = (await openShift())!;
      await db
        .update(fiscalOnlineShifts)
        .set({ businessDay: sql`${fiscalOnlineShifts.businessDay} - 1` })
        .where(eq(fiscalOnlineShifts.id, old.id));

      const order = await world.onlineOrder(STORE);
      const [sale] = await world.receiptsOf(order.orderId);
      const fresh = (await openShift())!;
      expect(fresh.id).not.toBe(old.id);
      expect(sale!.onlineShiftId).toBe(fresh.id);
      const oldDocs = await shiftDocuments(old.id);
      expect(oldDocs.at(-1)!.kind).toBe('shift_close');
      expect(
        (
          await db
            .select()
            .from(fiscalOnlineShifts)
            .where(eq(fiscalOnlineShifts.id, old.id))
        )[0]!.closedAt,
      ).not.toBeNull();
      const freshDocs = await shiftDocuments(fresh.id);
      expect(freshDocs[0]).toMatchObject({ kind: 'shift_open' });
      expect(freshDocs[0]!.seq).toBeGreaterThan(oldDocs.at(-1)!.seq);
      expect(sale!.seq).toBeGreaterThan(freshDocs[0]!.seq);
    });

    it('closes a shift open for 23 hours in the cron, and only then', async () => {
      await world.onlineOrder(STORE);
      const closer = app.get(OnlineShiftCloser);
      expect(await closer.closeStale()).toBeNull();

      const open = (await openShift())!;
      await db
        .update(fiscalOnlineShifts)
        .set({ openedAt: sql`now() - interval '24 hours'` })
        .where(eq(fiscalOnlineShifts.id, open.id));
      // The app's own cron may have closed it first: then closeStale is null.
      const closeId = await closer.closeStale();
      const docs = await shiftDocuments(open.id);
      expect(docs.filter((d) => d.kind === 'shift_close')).toHaveLength(1);
      expect(docs.at(-1)!.kind).toBe('shift_close');
      if (closeId !== null) expect(docs.at(-1)!.id).toBe(closeId);
      expect(await openShift()).toBeUndefined();
      expect(await closer.closeStale()).toBeNull();
    });

    it('keeps the provider the shift was opened with', async () => {
      await world.closeOnlineShift();
      await world.onlineOrder(STORE);
      control.active = other;
      const order = await world.onlineOrder(STORE);
      const [sale] = await world.receiptsOf(order.orderId);
      expect(sale!.provider).toBe('stub');
      control.active = provider;
    });

    it('never records a receipt of a shift after its shift_close', async () => {
      await world.onlineOrder(STORE);
      const open = (await openShift())!;
      // A paid order whose receipt is not recorded yet (no provider).
      control.active = null;
      const order = await world.onlineOrder(STORE);
      control.active = provider;
      await db
        .update(fiscalOnlineShifts)
        .set({ businessDay: sql`${fiscalOnlineShifts.businessDay} - 1` })
        .where(eq(fiscalOnlineShifts.id, open.id));
      const payment = await world.paymentOf(order.orderId);

      let closing: Promise<string | null> | undefined;
      let receiptId: string | null = null;
      // A receipt in flight: it holds the shift as a payment does.
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`select id from fiscal_online_shifts where id = ${open.id} for share`,
        );
        const [row] = await tx
          .insert(fiscalDocuments)
          .values({
            register: 'online',
            locationId: STORE,
            onlineShiftId: open.id,
            provider: 'stub',
            kind: 'sale',
            method: 'card',
            amount: 2000n,
            payload: { orderNumber: order.number, lines: [] },
            orderId: order.orderId,
            paymentId: payment.id,
          })
          .returning({ id: fiscalDocuments.id });
        receiptId = row!.id;
        closing = app.get(OnlineShiftCloser).closeStale();
        const deadline = Date.now() + 10_000;
        for (;;) {
          const waiting = await db.execute<{ n: number }>(sql`
            select count(*)::int as n from pg_stat_activity
            where datname = current_database()
              and wait_event_type = 'Lock'
              and query ilike '%fiscal_online_shifts%for update%'
          `);
          if (waiting.rows[0]!.n > 0) break;
          if (Date.now() > deadline) throw new Error('The close never waited');
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      });
      const closeId = await closing!;
      const docs = await shiftDocuments(open.id);
      const receipt = docs.find((d) => d.id === receiptId)!;
      const close = docs.find((d) => d.id === closeId)!;
      expect(close.kind).toBe('shift_close');
      expect(close.seq).toBeGreaterThan(receipt.seq);
      expect(docs.at(-1)!.id).toBe(closeId);
      // The order's receipt row of this test is not a real one: drop it.
      await db
        .delete(fiscalDocuments)
        .where(eq(fiscalDocuments.id, receiptId!));
    });

    it('opens one shift for two receipts at once', async () => {
      await world.closeOnlineShift();
      control.active = null;
      const a = await world.onlineOrder(STORE);
      const b = await world.onlineOrder(STORE);
      control.active = provider;
      const record = async (order: OnlineOrder) => {
        const payment = await world.paymentOf(order.orderId);
        return db.transaction((tx) =>
          documents.recordOnlineReceipt(tx, {
            kind: 'sale',
            orderId: order.orderId,
            paymentId: payment.id,
            refundId: null,
            returnAuthorizationId: null,
            amount: payment.amount,
            paymentProvider: payment.provider,
            paymentRef: payment.providerRef,
            userId: null,
          }),
        );
      };
      const [first, second] = await Promise.all([record(a), record(b)]);
      expect(first).not.toBeNull();
      expect(second).not.toBeNull();
      const open = (await openShift())!;
      const docs = await shiftDocuments(open.id);
      expect(docs.map((d) => d.kind).sort()).toEqual([
        'sale',
        'sale',
        'shift_open',
      ]);
      expect(docs[0]!.kind).toBe('shift_open');
    });
  });

  describe('registration', () => {
    it('registers the online queue in order, independent of a blocked counter queue', async () => {
      await drainOnline();
      await world.closeOnlineShift();
      await drainOnline();
      const store = await world.store('blocked');
      provider.script = (document) => {
        if (document.register === 'counter') throw new Error('network down');
      };
      await world.openShift('owner', store, '0').expect(201);

      const add = vi.spyOn(app.get(Outbox), 'add');
      provider.calls.length = 0;
      const order = await world.onlineOrder(STORE);
      const wake = add.mock.calls
        .flatMap(([, message]) => [message].flat())
        .filter((message) => message.topic === FISCAL_DOCUMENT_RECORDED_TOPIC);
      expect(wake.map((m) => m.key)).toEqual(['online', 'online']);
      expect(wake[0]!.payload).toMatchObject({
        register: 'online',
        locationId: null,
      });

      await drainOnline();
      const online = provider.calls.filter((c) => c.register === 'online');
      expect(online.map((c) => c.kind)).toEqual(['shift_open', 'sale']);
      expect(online.every((c) => c.cashier === null)).toBe(true);
      const [sale] = await world.receiptsOf(order.orderId);
      expect(sale!.state).toBe('registered');
      const blocked = await db
        .select()
        .from(fiscalDocuments)
        .where(eq(fiscalDocuments.locationId, store));
      expect(blocked.map((d) => d.state)).toEqual(['pending']);
    });

    it('settles a refund while the sale is still at the provider, without a deadlock', async () => {
      await drainOnline();
      let answer = () => {};
      const answered = new Promise<void>((resolve) => (answer = resolve));
      // Holds the sale's registration open: its transaction keeps its locks.
      provider.script = (document) =>
        document.kind === 'sale' ? answered : undefined;
      try {
        const order = await world.onlineOrder(STORE, { price: '2000' });
        const registering = registrar.processQueue(ONLINE_QUEUE);
        const salesSent = () =>
          provider.calls.filter((c) => c.kind === 'sale').length;
        await vi.waitFor(() => expect(salesSent()).toBe(1));

        await cancel(order);
        const refund = refundInFull(order, '2000').then(() => 'settled');
        const first = await Promise.race([
          refund,
          new Promise((resolve) => setTimeout(resolve, 5000, 'blocked')),
        ]);
        answer();
        await Promise.all([refund, registering]);
        await drainOnline();

        const docs = await world.receiptsOf(order.orderId);
        expect(docs.map((d) => [d.kind, d.state])).toEqual([
          ['sale', 'registered'],
          ['return', 'registered'],
        ]);
        // A registration rolled back by a deadlock would send the sale again.
        expect(salesSent()).toBe(1);
        expect(first).toBe('settled');
      } finally {
        answer();
      }
    }, 30_000);
  });

  describe('email', () => {
    const mailsOf = (orderId: string) =>
      db.select().from(notifications).where(eq(notifications.orderId, orderId));

    it('queues one receipt mail when a sale is registered, and one for a return', async () => {
      const order = await world.onlineOrder(STORE, { price: '2000' });
      const [row] = await db
        .select({ email: orders.contactEmail })
        .from(orders)
        .where(eq(orders.id, order.orderId));
      const email = row!.email;
      await drainOnline();
      const [sale] = await world.receiptsOf(order.orderId);
      const mails = (await mailsOf(order.orderId)).filter((m) =>
        m.template.startsWith('order.fiscal'),
      );
      expect(mails).toHaveLength(1);
      expect(mails[0]).toMatchObject({
        template: 'order.fiscal_receipt',
        recipient: email,
        dedupeKey: `fiscal:${sale!.id}`,
        locale: 'en',
      });
      // Registering again changes nothing.
      await registrar.processQueue(ONLINE_QUEUE);
      expect(
        (await mailsOf(order.orderId)).filter((m) =>
          m.template.startsWith('order.fiscal'),
        ),
      ).toHaveLength(1);

      await cancel(order);
      await refundInFull(order, '2000');
      await drainOnline();
      const back = (await world.receiptsOf(order.orderId)).find(
        (d) => d.kind === 'return',
      )!;
      const returnMail = (await mailsOf(order.orderId)).find(
        (m) => m.template === 'order.fiscal_return_receipt',
      )!;
      expect(returnMail).toMatchObject({
        recipient: email,
        dedupeKey: `fiscal:${back.id}`,
      });
    });

    it('queues nothing for an order without an email', async () => {
      const order = await world.onlineOrder(STORE, { email: null });
      await drainOnline();
      const [sale] = await world.receiptsOf(order.orderId);
      expect(sale!.state).toBe('registered');
      expect(
        (await mailsOf(order.orderId)).filter((m) =>
          m.template.startsWith('order.fiscal'),
        ),
      ).toEqual([]);
    });
  });

  describe('access', () => {
    it('shows a florist the receipts of their store and not the online shift documents', async () => {
      const mine = await world.onlineOrder(STORE);
      const theirs = await world.onlineOrder(OTHER_STORE);
      const [receipt] = await world.receiptsOf(mine.orderId);
      const [foreign] = await world.receiptsOf(theirs.orderId);
      const shift = (await openShift())!;
      const shiftOpen = (await shiftDocuments(shift.id)).find(
        (d) => d.kind === 'shift_open',
      )!;

      const list = await world
        .as('florist')
        .get(`/fiscal/documents?onlineShiftId=${shift.id}&limit=200`)
        .expect(200);
      const ids = list.body.items.map((d: { id: string }) => d.id);
      expect(ids).toContain(receipt!.id);
      expect(ids).not.toContain(foreign!.id);
      expect(ids).not.toContain(shiftOpen.id);
      expect(
        list.body.items.every(
          (d: { locationId: string | null }) => d.locationId !== null,
        ),
      ).toBe(true);

      const mineDetail = await world
        .as('florist')
        .get(`/fiscal/documents/${receipt!.id}`)
        .expect(200);
      expect(mineDetail.body).toMatchObject({
        register: 'online',
        onlineShiftId: shift.id,
        cashShiftId: null,
        locationId: STORE,
        paymentProvider: 'fake',
        paymentRef: `fake_${mine.paymentId}`,
        user: null,
      });
      await world
        .as('florist')
        .get(`/fiscal/documents/${shiftOpen.id}`)
        .expect(403);
      await world
        .as('florist')
        .get(`/fiscal/documents/${foreign!.id}`)
        .expect(403);
    });

    it('shows the owner and the admin both, and filters by register and online shift', async () => {
      const order = await world.onlineOrder(STORE);
      const shift = (await openShift())!;
      const shiftOpen = (await shiftDocuments(shift.id)).find(
        (d) => d.kind === 'shift_open',
      )!;
      for (const who of ['owner', 'admin']) {
        const online = await world
          .as(who)
          .get(`/fiscal/documents?register=online&onlineShiftId=${shift.id}`)
          .expect(200);
        const ids = online.body.items.map((d: { id: string }) => d.id);
        expect(ids).toContain(shiftOpen.id);
        expect(ids).toContain((await world.receiptsOf(order.orderId))[0]!.id);
        expect(
          online.body.items.every(
            (d: { register: string; onlineShiftId: string }) =>
              d.register === 'online' && d.onlineShiftId === shift.id,
          ),
        ).toBe(true);
        const detail = await world
          .as(who)
          .get(`/fiscal/documents/${shiftOpen.id}`)
          .expect(200);
        expect(detail.body).toMatchObject({
          register: 'online',
          locationId: null,
          cashShiftId: null,
          user: null,
        });
      }
      const counter = await world
        .as('owner')
        .get('/fiscal/documents?register=counter&limit=200')
        .expect(200);
      expect(
        counter.body.items.every(
          (d: { register: string }) => d.register === 'counter',
        ),
      ).toBe(true);
      await world
        .as('owner')
        .get('/fiscal/documents?register=nope')
        .expect(400);
    });

    it('answers by permission: fiscal:read only', async () => {
      for (const who of ['owner', 'admin', 'florist', 'courier']) {
        const role = who as 'owner' | 'admin' | 'florist' | 'courier';
        const allowed = permissionsOf(role).includes('fiscal:read');
        await world
          .as(who)
          .get('/fiscal/documents?register=online')
          .expect(allowed ? 200 : 403);
      }
    });
  });
});
