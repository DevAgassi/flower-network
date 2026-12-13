// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
// The database is shared with other specs: every corruption happens inside a
// transaction that is rolled back, and the runs the spec makes are deleted.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../src/database/database.module.js';
import { stockReconciliations } from '../src/inventory/inventory.schema.js';
import { LEDGER_CHECKS } from '../src/inventory/ledger-checks.js';
import {
  LEDGER_RECONCILIATION_LOCK,
  LedgerReconciliation,
} from '../src/inventory/ledger-reconciliation.service.js';
import { FiscalWorld } from './fiscal-helpers.js';

class Rollback extends Error {}

describe('Ledger reconciliation (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let world: FiscalWorld;
  let service: LedgerReconciliation;
  let storeId: string;
  let variantId: string;
  /** Rows this spec made, deleted afterwards. */
  const runIds: string[] = [];

  const track = <T extends object>(result: T): T => {
    const { id } = result as { id?: string | null };
    if (id) runIds.push(id);
    return result;
  };

  const rowCount = async (): Promise<number> => {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(stockReconciliations);
    return row!.n;
  };

  const runById = async (id: string) => {
    const [row] = await db
      .select()
      .from(stockReconciliations)
      .where(eq(stockReconciliations.id, id));
    return row!;
  };

  const violations = (
    checks: { name: string; violations: number }[],
    name: string,
  ): number => checks.find((c) => c.name === name)!.violations;

  /** Applies `corrupt` in a transaction, inspects inside it and always rolls back. */
  const inspectCorrupted = async (
    corrupt: (tx: Transaction) => Promise<unknown>,
  ) => {
    let before: Awaited<ReturnType<LedgerReconciliation['inspect']>> = [];
    let after: typeof before = [];
    // One snapshot, as in `reconcile()`: other specs deleting their data
    // meanwhile must not change the counts between the two inspections.
    await db
      .transaction(
        async (tx) => {
          before = await service.inspect(tx);
          await corrupt(tx);
          after = await service.inspect(tx);
          throw new Rollback();
        },
        { isolationLevel: 'repeatable read' },
      )
      .catch((err: unknown) => {
        if (!(err instanceof Rollback)) throw err;
      });
    return { before, after };
  };

  const metric = async (name: string): Promise<string[]> => {
    const response = await request(app.getHttpServer())
      .get('/metrics')
      .expect(200);
    return response.text.split('\n').filter((line) => line.startsWith(name));
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    service = app.get(LedgerReconciliation);
    world = new FiscalWorld(app, db);
    await world.staff('owner', 'owner');
    storeId = await world.store('ledger');
    variantId = (await world.variant(storeId, '10', 5)).id;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (!app) return;
    if (runIds.length) {
      await db
        .delete(stockReconciliations)
        .where(inArray(stockReconciliations.id, runIds));
    }
    await world.cleanup();
    await app.close();
  });

  it('records a run with every ledger check', async () => {
    const result = track(await service.reconcile());
    expect(['clean', 'mismatch']).toContain(result.status);
    if (result.status === 'skipped') throw new Error('unexpected skip');
    expect(result.checks.map((c) => c.name)).toEqual(
      LEDGER_CHECKS.map((c) => c.name),
    );

    const row = await runById(result.id!);
    expect(row.status).toBe(result.status);
    expect(row.error).toBeNull();
    expect(row.finishedAt.getTime()).toBeGreaterThanOrEqual(
      row.startedAt.getTime(),
    );
    expect(row.checks.map((c) => c.name)).toEqual(
      LEDGER_CHECKS.map((c) => c.name),
    );
  });

  it('finds stock changed without a movement', async () => {
    const { before, after } = await inspectCorrupted((tx) =>
      tx.execute(sql`
        update location_stocks set physical_qty = physical_qty + 1
        where location_id = ${storeId} and variant_id = ${variantId}
      `),
    );
    for (const name of ['stock_equals_ledger', 'batches_equal_stock']) {
      expect(violations(after, name)).toBe(violations(before, name) + 1);
    }
    // Samples are capped at five rows; on a database without other
    // mismatches of this check the corrupted key is the only one.
    if (violations(before, 'stock_equals_ledger') === 0) {
      const check = after.find((c) => c.name === 'stock_equals_ledger')!;
      expect(check.samples).toEqual([
        expect.objectContaining({
          location_id: storeId,
          variant_id: variantId,
          physical_qty: 6,
          ledger_qty: 5,
        }),
      ]);
    }
  });

  it('finds a reservation count that no reservation backs', async () => {
    const { before, after } = await inspectCorrupted((tx) =>
      tx.execute(sql`
        update location_stocks set reserved_qty = reserved_qty + 1
        where location_id = ${storeId} and variant_id = ${variantId}
      `),
    );
    expect(violations(after, 'reserved_qty_matches_reservations')).toBe(
      violations(before, 'reserved_qty_matches_reservations') + 1,
    );
  });

  it('leaves the data as it was after the corruption tests', async () => {
    const [stock] = (
      await db.execute<{ physical_qty: number; reserved_qty: number }>(sql`
        select physical_qty, reserved_qty from location_stocks
        where location_id = ${storeId} and variant_id = ${variantId}
      `)
    ).rows;
    expect(stock).toEqual({ physical_qty: 5, reserved_qty: 0 });
  });

  it('skips the run while another instance holds the lock', async () => {
    const before = await rowCount();
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${LEDGER_RECONCILIATION_LOCK}::text, 0))`,
      );
      expect(await service.reconcile()).toEqual({ status: 'skipped' });
    });
    expect(await rowCount()).toBe(before);
  });

  it('stores a failed run with its error and never throws', async () => {
    vi.spyOn(service, 'inspect').mockRejectedValueOnce(new Error('boom'));
    const result = track(await service.reconcile());
    expect(result).toMatchObject({ status: 'failed', checks: [] });
    expect(result).toHaveProperty('id', expect.any(String));

    const row = await runById((result as { id: string }).id);
    expect(row).toMatchObject({ status: 'failed', error: 'boom', checks: [] });
  });

  it('exposes the last completed run as metrics, and a failed run does not move it', async () => {
    const completed = track(await service.reconcile());
    expect(['clean', 'mismatch']).toContain(completed.status);
    const [latest] = await db
      .select()
      .from(stockReconciliations)
      .where(inArray(stockReconciliations.status, ['clean', 'mismatch']))
      .orderBy(sql`id desc`)
      .limit(1);

    const mismatches = await metric('inventory_ledger_mismatches{');
    expect(
      mismatches.some((line) =>
        line.startsWith(
          'inventory_ledger_mismatches{check="stock_equals_ledger"}',
        ),
      ),
    ).toBe(true);
    const timestampName =
      'inventory_ledger_reconciliation_last_completed_timestamp_seconds';
    const readTimestamp = async () => {
      const [line] = await metric(`${timestampName} `);
      return Number(line!.split(' ')[1]);
    };
    const first = await readTimestamp();
    expect(first).toBeCloseTo(latest!.finishedAt.getTime() / 1000, 3);

    vi.spyOn(service, 'inspect').mockRejectedValueOnce(new Error('boom'));
    track(await service.reconcile());
    expect(await readTimestamp()).toBe(first);
  });
});
