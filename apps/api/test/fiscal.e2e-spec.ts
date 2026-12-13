// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
// Runs with the stub provider; provider failures are in fiscal-registration.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { DATABASE } from '../src/database/database.module.js';
import { FiscalRegistrar } from '../src/fiscal/fiscal-registrar.service.js';
import { type StaffRole } from '../src/identity/identity.schema.js';
import { permissionsOf } from '../src/identity/permissions.js';
import { orders } from '../src/orders/orders.schema.js';
import { cashShifts } from '../src/pos/pos.schema.js';
import { FiscalWorld } from './fiscal-helpers.js';

const ROLES = ['owner', 'admin', 'florist', 'courier'] as const;

interface Doc {
  id: string;
  seq: string;
  kind: string;
  state: string;
  amount: string | null;
  method: string | null;
  fiscalNumber: string | null;
  relatedDocumentId: string | null;
  orderNumber: string | null;
  locationId: string;
  cashShiftId: string;
  attempts: number;
  provider: string;
}

describe('Fiscal documents (e2e)', () => {
  let app: INestApplication<App>;
  let world: FiscalWorld;
  let STORE_A: string;
  let STORE_B: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    world = new FiscalWorld(app, app.get(DATABASE));
    STORE_A = await world.store('a');
    STORE_B = await world.store('b');
    await world.staff('owner', 'owner');
    await world.staff('admin', 'admin');
    await world.staff('florist', 'florist', [STORE_A]);
    await world.staff('courier', 'courier', [STORE_A]);
  });

  afterAll(async () => {
    if (!app) return;
    await world.cleanup();
    await app.close();
  });

  /** Registers the store's queue (the relay may help) until nothing is pending. */
  const registerAll = async (shiftId: string, locationId: string) => {
    await vi.waitFor(
      async () => {
        await app
          .get(FiscalRegistrar)
          .processQueue({ register: 'counter', locationId });
        const docs = await world.documentsOf(shiftId);
        expect(docs.filter((d) => d.state !== 'registered')).toEqual([]);
      },
      { timeout: 20_000, interval: 200 },
    );
  };

  const listDocs = async (who: string, query: string): Promise<Doc[]> => {
    const { body } = await world.as(who).get(`/fiscal/documents${query}`);
    return body.items as Doc[];
  };

  const refund = (number: string, paymentId: string, body: object) =>
    world
      .http()
      .post(`/orders/${number}/refunds`)
      .set('Authorization', `Bearer ${world.sessions.owner}`)
      .set('Idempotency-Key', randomUUID())
      .send({ paymentId, ...body });

  const paymentOf = async (number: string): Promise<string> => {
    const { body } = await world
      .as('owner')
      .get(`/orders/${number}/payments`)
      .expect(200);
    return body.items[0].id as string;
  };

  describe('one shift of a store', () => {
    let shiftId: string;
    let cashSale: { number: string; lines: { name: string; total: string }[] };
    let cardSale: { number: string };
    let handoverNumber: string;
    let returnRefundId: string;
    let docs: Doc[];

    it('records one document per counter event, in order, and registers them', async () => {
      const flowerA = await world.variant(STORE_A, '3000');
      const flowerB = await world.variant(STORE_A, '1500');
      const flowerC = await world.variant(STORE_A, '5000');

      const { body: shift } = await world
        .openShift('owner', STORE_A, '100000')
        .expect(201);
      shiftId = shift.id as string;

      // Cash sale: two lines, 2 x 3000 and 1 x 1500.
      const { body: cash } = await world
        .sell(
          'owner',
          STORE_A,
          [
            { variantId: flowerA.id, qty: 2 },
            { variantId: flowerB.id, qty: 1 },
          ],
          '7500',
          'pos_cash',
        )
        .expect(201);
      cashSale = {
        number: cash.number,
        lines: [
          { name: flowerA.name, total: '6000' },
          { name: flowerB.name, total: '1500' },
        ],
      };
      const { body: card } = await world
        .sell(
          'owner',
          STORE_A,
          [{ variantId: flowerC.id, qty: 1 }],
          '5000',
          'pos_card',
        )
        .expect(201);
      cardSale = { number: card.number };

      handoverNumber = await world.readyPickupOrder(STORE_A, '12000');
      await world
        .as('owner')
        .post(`/pos/pickups/${handoverNumber}/handover`, {
          payment: { method: 'pos_cash', amount: '12000', cashDue: '12000' },
        })
        .expect(200);

      await world
        .cashOperation('owner', shiftId, { kind: 'cash_in', amount: '500' })
        .expect(201);
      await world
        .cashOperation('owner', shiftId, { kind: 'cash_out', amount: '300' })
        .expect(201);

      // Cash refund of one returned piece of the first line (reason return).
      const { body: order } = await world
        .as('owner')
        .get(`/orders/${cashSale.number}`)
        .expect(200);
      const lineA = (
        order.items as { id: string; productName?: string; name?: string }[]
      )[0]!;
      const { body: ret } = await world
        .as('owner')
        .post('/returns', {
          orderNumber: cashSale.number,
          reason: 'quality',
          items: [{ orderItemId: lineA.id, qty: 1, decision: 'not_returned' }],
        })
        .expect(201);
      await world.as('owner').post(`/returns/${ret.id}/receive`).expect(200);
      const { body: cashRefund } = await refund(
        cashSale.number,
        await paymentOf(cashSale.number),
        { amount: '3000', reason: 'return', returnId: ret.id },
      ).expect(201);
      returnRefundId = cashRefund.id as string;

      // Card refund, compensation: the whole order is the source of the lines.
      await refund(cardSale.number, await paymentOf(cardSale.number), {
        amount: '2000',
        reason: 'compensation',
        note: 'Wilted',
      }).expect(201);

      await world.closeShift('owner', shiftId, '0').expect(200);

      docs = (await world.documentsOf(shiftId)) as unknown as Doc[];
      expect(docs.map((d) => d.kind)).toEqual([
        'shift_open',
        'sale',
        'sale',
        'sale',
        'cash_in',
        'cash_out',
        'return',
        'return',
        'shift_close',
      ]);
      expect(docs.map((d) => d.amount?.toString() ?? null)).toEqual([
        null,
        '7500',
        '5000',
        '12000',
        '500',
        '300',
        '3000',
        '2000',
        null,
      ]);
      expect(docs.map((d) => d.method)).toEqual([
        null,
        'cash',
        'card',
        'cash',
        null,
        null,
        'cash',
        'card',
        null,
      ]);
      expect(docs.every((d) => d.locationId === STORE_A)).toBe(true);

      await registerAll(shiftId, STORE_A);
      const registered = (await world.documentsOf(shiftId)) as unknown as Doc[];
      expect(registered.map((d) => d.state)).toEqual(
        Array(9).fill('registered'),
      );
      for (const d of registered) {
        expect(d.fiscalNumber).toBe(`STUB-${d.id}`);
        expect(d.provider).toBe('stub');
      }
    });

    it('shows the lines of a sale as the order line totals', async () => {
      const sale = docs[1]!;
      const { body } = await world
        .as('owner')
        .get(`/fiscal/documents/${sale.id}`)
        .expect(200);
      expect(body).toMatchObject({
        kind: 'sale',
        amount: '7500',
        orderNumber: cashSale.number,
        method: 'cash',
        openingCash: null,
      });
      const lines = body.lines as {
        kind: string;
        name: string;
        quantity: number;
        amount: string;
      }[];
      expect(
        lines.map((l) => ({ kind: l.kind, amount: l.amount, qty: l.quantity })),
      ).toEqual([
        { kind: 'item', amount: '6000', qty: 2 },
        { kind: 'item', amount: '1500', qty: 1 },
      ]);
      expect(lines.map((l) => l.name)).toEqual(
        cashSale.lines.map((l) => l.name),
      );
      expect(lines.reduce((sum, l) => sum + BigInt(l.amount), 0n)).toBe(7500n);

      const handover = docs[3]!;
      const { body: detail } = await world
        .as('owner')
        .get(`/fiscal/documents/${handover.id}`)
        .expect(200);
      expect(detail.orderNumber).toBe(handoverNumber);
      expect(detail.lines).toHaveLength(1);
      expect(detail.lines[0]).toMatchObject({ kind: 'item', amount: '12000' });
    });

    it('lists only the returned pieces on a return refund and links it to its sale', async () => {
      const ret = docs[6]!;
      const { body } = await world
        .as('owner')
        .get(`/fiscal/documents/${ret.id}`)
        .expect(200);
      expect(body).toMatchObject({
        kind: 'return',
        amount: '3000',
        refundId: returnRefundId,
        relatedDocumentId: docs[1]!.id,
        orderNumber: cashSale.number,
      });
      expect(body.lines).toEqual([
        {
          kind: 'item',
          name: cashSale.lines[0]!.name,
          sku: expect.any(String),
          quantity: 1,
          amount: '3000',
        },
      ]);

      // A compensation refund shares its amount over the whole order.
      const { body: compensation } = await world
        .as('owner')
        .get(`/fiscal/documents/${docs[7]!.id}`)
        .expect(200);
      expect(compensation.relatedDocumentId).toBe(docs[2]!.id);
      expect(compensation.lines).toHaveLength(1);
      expect(compensation.lines[0]).toMatchObject({ amount: '2000' });
    });

    it('filters and pages the list, newest first', async () => {
      const all = await listDocs('owner', `?cashShiftId=${shiftId}&limit=200`);
      expect(all.map((d) => d.id)).toEqual(
        [...docs].reverse().map((d) => d.id),
      );
      const returns = await listDocs(
        'owner',
        `?cashShiftId=${shiftId}&kind=return`,
      );
      expect(returns).toHaveLength(2);
      const failed = await listDocs(
        'owner',
        `?cashShiftId=${shiftId}&state=failed`,
      );
      expect(failed).toEqual([]);
      const [orderRow] = await world.db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.number, cashSale.number));
      const ofOrder = await listDocs('owner', `?orderId=${orderRow!.id}`);
      expect(ofOrder.map((d) => d.kind).sort()).toEqual(['return', 'sale']);

      const first = await world
        .as('owner')
        .get(`/fiscal/documents?cashShiftId=${shiftId}&limit=4`)
        .expect(200);
      expect(first.body.items).toHaveLength(4);
      const second = await world
        .as('owner')
        .get(
          `/fiscal/documents?cashShiftId=${shiftId}&limit=4&cursor=${first.body.nextCursor}`,
        )
        .expect(200);
      expect(second.body.items[0].id).toBe([...docs].reverse()[4]!.id);
    });
  });

  describe('repeated cash operations', () => {
    it('records one service receipt for a repeated key', async () => {
      const shift = await world.openShift('owner', STORE_B, '0').expect(201);
      const shiftId = shift.body.id as string;
      const key = randomUUID();
      await world
        .cashOperation(
          'owner',
          shiftId,
          { kind: 'cash_in', amount: '700' },
          key,
        )
        .expect(201);
      await world
        .cashOperation(
          'owner',
          shiftId,
          { kind: 'cash_in', amount: '700' },
          key,
        )
        .expect(201);
      const docs = await world.documentsOf(shiftId);
      expect(docs.map((d) => d.kind)).toEqual(['shift_open', 'cash_in']);
      await world.closeShift('owner', shiftId, '700').expect(200);
    });
  });

  describe('permissions', () => {
    let docA: string;
    let docB: string;
    let shiftB: string;

    beforeAll(async () => {
      const shiftA = await world.openShift('owner', STORE_A, '0').expect(201);
      docA = (await world.documentsOf(shiftA.body.id))[0]!.id;
      const openB = await world.openShift('owner', STORE_B, '0').expect(201);
      shiftB = openB.body.id as string;
      docB = (await world.documentsOf(shiftB))[0]!.id;
    });

    afterAll(async () => {
      // The shifts stay open for cleanup, which deletes them.
    });

    it('lets the roles with fiscal:read read and refuses the others', async () => {
      for (const role of ROLES as readonly StaffRole[]) {
        const allowed = permissionsOf(role).includes('fiscal:read');
        await world
          .as(role)
          .get('/fiscal/documents')
          .expect(allowed ? 200 : 403);
        await world
          .as(role)
          .get(`/fiscal/documents/${docA}`)
          .expect(allowed ? 200 : 403);
      }
    });

    it('limits a florist to the stores they work at', async () => {
      await world
        .as('florist')
        .get(`/fiscal/documents?locationId=${STORE_B}`)
        .expect(403);
      await world.as('florist').get(`/fiscal/documents/${docB}`).expect(403);
      const mine = await listDocs('florist', '?limit=200');
      expect(mine.length).toBeGreaterThan(0);
      expect(mine.every((d) => d.locationId === STORE_A)).toBe(true);
      expect(mine.some((d) => d.id === docB)).toBe(false);
      const ownerAll = await listDocs('owner', `?locationId=${STORE_B}`);
      expect(ownerAll.some((d) => d.id === docB)).toBe(true);
      // A filter of another store's shift is cut by the scope: nothing.
      expect(await listDocs('florist', `?cashShiftId=${shiftB}`)).toEqual([]);
    });

    it('answers 404 for an unknown document and 400 for a bad id', async () => {
      await world
        .as('owner')
        .get(`/fiscal/documents/${randomUUID()}`)
        .expect(404);
      await world.as('owner').get('/fiscal/documents/not-a-uuid').expect(400);
      await world.as('owner').get('/fiscal/documents?state=nope').expect(400);
    });

    it('needs a session', async () => {
      await request(app.getHttpServer()).get('/fiscal/documents').expect(401);
      await request(app.getHttpServer())
        .get(`/fiscal/documents/${docA}`)
        .expect(401);
    });
  });

  describe('cash rounding (POS-07)', () => {
    it('records the rounding and the step of a cash receipt, none for a card', async () => {
      const store = await world.store('c');
      const { body: shift } = await world
        .openShift('owner', store, '0')
        .expect(201);
      const shiftId = shift.id as string;
      // The step is a network setting that other specs sell under at the same
      // time: give this one shift its step directly.
      await world.db
        .update(cashShifts)
        .set({ cashRoundingStep: 50 })
        .where(eq(cashShifts.id, shiftId));

      const flower = await world.variant(store, '12345');
      const other = await world.variant(store, '12345');
      const { body: cash } = await world
        .sell(
          'owner',
          store,
          [{ variantId: flower.id, qty: 1 }],
          '12345',
          'pos_cash',
          '12350',
        )
        .expect(201);
      expect(cash.payment).toMatchObject({
        amount: '12345',
        cashRounding: '5',
      });
      await world
        .sell(
          'owner',
          store,
          [{ variantId: other.id, qty: 1 }],
          '12345',
          'pos_card',
        )
        .expect(201);
      await world.closeShift('owner', shiftId, '12350').expect(200);

      await registerAll(shiftId, store);
      const docs = await world.documentsOf(shiftId);
      const sales = docs.filter((d) => d.kind === 'sale');
      expect(sales).toHaveLength(2);
      const [cashDoc, cardDoc] = sales;
      expect(cashDoc).toMatchObject({
        method: 'cash',
        amount: 12345n,
        cashRounding: 5n,
        state: 'registered',
        payload: { cashRoundingStep: 50 },
      });
      expect(cardDoc).toMatchObject({
        method: 'card',
        amount: 12345n,
        cashRounding: 0n,
        state: 'registered',
      });
      expect(cardDoc!.payload).not.toHaveProperty('cashRoundingStep');
    });
  });
});
