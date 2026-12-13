// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
// Replaces the provider registry, so this spec runs alone (vitest.config.e2e.ts).
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { DATABASE } from '../src/database/database.module.js';
import {
  type FiscalDocumentInput,
  type FiscalProvider,
  type FiscalRegistration,
  PermanentFiscalError,
} from '../src/fiscal/fiscal-provider.js';
import { FiscalDocuments } from '../src/fiscal/fiscal-documents.service.js';
import { FiscalProviders } from '../src/fiscal/fiscal-providers.js';
import { FiscalRegistrar } from '../src/fiscal/fiscal-registrar.service.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import { cashShifts } from '../src/pos/pos.schema.js';
import { FiscalWorld } from './fiscal-helpers.js';

/** A provider the test steers: it records every call and may fail. */
class ScriptedProvider implements FiscalProvider {
  readonly name = 'stub';
  readonly calls: FiscalDocumentInput[] = [];
  script: (document: FiscalDocumentInput) => Promise<void> | void = () =>
    undefined;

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
  get(name: string) {
    return this.active?.name === name ? this.active : null;
  },
};

describe('Fiscal registration (e2e)', () => {
  let app: INestApplication<App>;
  let world: FiscalWorld;
  let registrar: FiscalRegistrar;
  let ownerId: string;
  const provider = new ScriptedProvider();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(FiscalProviders)
      .useValue(control)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    world = new FiscalWorld(app, app.get(DATABASE));
    registrar = app.get(FiscalRegistrar);
    ownerId = await world.staff('owner', 'owner');
  });

  afterAll(async () => {
    control.active = null;
    if (!app) return;
    await world.cleanup();
    await app.close();
  });

  beforeEach(() => {
    provider.calls.length = 0;
    provider.script = () => undefined;
    control.active = provider;
  });

  const documentRows = (shiftId: string) => world.documentsOf(shiftId);

  /** Waits until no document of the shift is pending (the relay and the test both drive the queue). */
  const drain = (shiftId: string, locationId: string) =>
    vi.waitFor(
      async () => {
        await registrar.processQueue({ register: 'counter', locationId });
        const rows = await documentRows(shiftId);
        expect(rows.filter((d) => d.state === 'pending')).toEqual([]);
      },
      { timeout: 20_000, interval: 200 },
    );

  const shiftOf = async (storeId: string, openingCash = '10000') => {
    const { body } = await world
      .openShift('owner', storeId, openingCash)
      .expect(201);
    return body.id as string;
  };

  it('records nothing and keeps the counter working when fiscalization is off', async () => {
    control.active = null;
    const store = await world.store('off');
    const flower = await world.variant(store, '2000');
    const shiftId = await shiftOf(store);
    await world
      .sell('owner', store, [{ variantId: flower.id, qty: 1 }], '2000')
      .expect(201);
    await world
      .cashOperation('owner', shiftId, { kind: 'cash_in', amount: '100' })
      .expect(201);
    await world.closeShift('owner', shiftId, '12100').expect(200);
    expect(await documentRows(shiftId)).toEqual([]);
  });

  it('records nothing in a shift opened without a provider, also after one is enabled', async () => {
    control.active = null;
    const store = await world.store('late');
    const flower = await world.variant(store, '2000');
    const shiftId = await shiftOf(store);

    control.active = provider;
    await world
      .sell('owner', store, [{ variantId: flower.id, qty: 1 }], '2000')
      .expect(201);
    await world
      .cashOperation('owner', shiftId, { kind: 'cash_in', amount: '100' })
      .expect(201);
    await world.closeShift('owner', shiftId, '12100').expect(200);
    expect(await documentRows(shiftId)).toEqual([]);

    // The next shift is fiscal.
    const next = await shiftOf(store);
    expect((await documentRows(next)).map((d) => d.kind)).toEqual([
      'shift_open',
    ]);
    await drain(next, store);
    await world.closeShift('owner', next, '10000').expect(200);
    await drain(next, store);
    expect((await documentRows(next)).map((d) => d.kind)).toEqual([
      'shift_open',
      'shift_close',
    ]);
  });

  it('keeps a failed head pending, holds the store queue and registers in order after recovery', async () => {
    const down = await world.store('down');
    const other = await world.store('other');
    provider.script = (document) => {
      if (document.locationId === down) throw new Error('network down');
    };

    const shiftId = await shiftOf(down);
    await world
      .cashOperation('owner', shiftId, { kind: 'cash_in', amount: '100' })
      .expect(201);
    const otherShift = await shiftOf(other);

    // Another store is not blocked.
    await drain(otherShift, other);
    expect((await documentRows(otherShift))[0]!.state).toBe('registered');

    await vi.waitFor(
      async () => {
        const [head] = await documentRows(shiftId);
        expect(head!.attempts).toBe(1);
      },
      { timeout: 20_000, interval: 200 },
    );
    let [head, later] = await documentRows(shiftId);
    expect(head).toMatchObject({
      kind: 'shift_open',
      state: 'pending',
      attempts: 1,
      lastError: 'network down',
    });
    expect(head!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    expect(later).toMatchObject({
      kind: 'cash_in',
      state: 'pending',
      attempts: 0,
    });
    // The head is not retried before its backoff and the later one never runs.
    expect(
      await registrar.registerNext({ register: 'counter', locationId: down }),
    ).toBe('waiting');
    expect(provider.calls.filter((c) => c.locationId === down)).toHaveLength(1);

    // The provider recovers and the backoff passes.
    provider.script = () => undefined;
    await world.db
      .update(fiscalDocuments)
      .set({ nextAttemptAt: sql`now() - interval '1 second'` })
      .where(eq(fiscalDocuments.id, head!.id));
    await drain(shiftId, down);
    [head, later] = await documentRows(shiftId);
    expect([head!.state, later!.state]).toEqual(['registered', 'registered']);
    const order = provider.calls
      .filter((c) => c.locationId === down)
      .map((c) => c.documentId);
    // The failed attempt, then the head again, then the next document.
    expect(order).toEqual([head!.id, head!.id, later!.id]);
  });

  it('marks a rejected document failed and registers the next one', async () => {
    const store = await world.store('rejected');
    provider.script = (document) => {
      if (document.kind === 'cash_in') {
        throw new PermanentFiscalError('The amount is not accepted');
      }
    };
    const shiftId = await shiftOf(store);
    await world
      .cashOperation('owner', shiftId, { kind: 'cash_in', amount: '100' })
      .expect(201);
    await world
      .cashOperation('owner', shiftId, { kind: 'cash_out', amount: '50' })
      .expect(201);
    await drain(shiftId, store);
    const rows = await documentRows(shiftId);
    expect(rows.map((d) => [d.kind, d.state])).toEqual([
      ['shift_open', 'registered'],
      ['cash_in', 'failed'],
      ['cash_out', 'registered'],
    ]);
    expect(rows[1]).toMatchObject({
      attempts: 1,
      lastError: 'The amount is not accepted',
    });
  });

  it('answers busy while another registrar holds the store and never registers a document twice', async () => {
    const store = await world.store('busy');
    provider.script = () => new Promise((resolve) => setTimeout(resolve, 30));
    const shiftId = await shiftOf(store);
    for (let n = 0; n < 4; n += 1) {
      await world
        .cashOperation('owner', shiftId, { kind: 'cash_in', amount: '10' })
        .expect(201);
    }

    // A transaction holds the store's queue lock: a registrar backs off.
    await world.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`fiscal:${store}`}::text, 0))`,
      );
      expect(
        await registrar.registerNext({
          register: 'counter',
          locationId: store,
        }),
      ).toBe('busy');
    });

    // Two registrars at once: every document is registered exactly once.
    await Promise.all([
      registrar.processQueue({ register: 'counter', locationId: store }),
      registrar.processQueue({ register: 'counter', locationId: store }),
    ]);
    await drain(shiftId, store);
    const rows = await documentRows(shiftId);
    expect(rows.map((d) => d.state)).toEqual(Array(5).fill('registered'));
    const called = provider.calls
      .filter((c) => c.locationId === store)
      .map((c) => c.documentId);
    expect(called).toEqual(rows.map((d) => d.id));
  });

  it('survives amounts above 2^53', async () => {
    // The API caps money inputs far below 2^53: record through the service.
    const big = 2n ** 53n + 1n;
    const store = await world.store('big');
    const shiftId = await world.db.transaction(async (tx) => {
      const [shift] = await tx
        .insert(cashShifts)
        .values({ locationId: store, openedBy: ownerId, openingCash: big })
        .returning({ id: cashShifts.id });
      await app.get(FiscalDocuments).openShift(tx, {
        locationId: store,
        cashShiftId: shift!.id,
        openingCash: big,
        userId: ownerId,
      });
      return shift!.id;
    });
    const [open] = await documentRows(shiftId);
    expect(open!.payload.openingCash).toBe(big.toString());
    await drain(shiftId, store);
    const call = provider.calls.find((c) => c.documentId === open!.id);
    expect(call).toMatchObject({ kind: 'shift_open', openingCash: big });
  });
});
