// Uses the real PostgreSQL and Redis: run `pnpm infra:up`. The seed runs into
// its own database, created here and dropped afterwards.
import { randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { sql, type SQL } from 'drizzle-orm';
import { loadEnv } from '../src/config/env-files.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { checkInvariants } from '../src/seed/invariants.js';
import {
  mediaStorageKeys,
  nonEmptyTables,
  resetBusinessData,
} from '../src/seed/reset.js';
import { runSeed, type SeedSummary } from '../src/seed/seed-runner.js';
import { SeedModule } from '../src/seed/seed.module.js';
import { dropDatabase, prepareDatabase } from '../src/seed/target-database.js';
import { ObjectStorage } from '../src/storage/object-storage.js';

const SEED = 7;
const DATABASE_NAME = `flower_seed_e2e_${randomUUID().slice(0, 8).replace(/-/g, '')}`;
/** A fixed "today" keeps the run independent of the weekday; its 14 days include the 1st of June. */
const TODAY = new Date('2026-06-10T09:00:00Z');

describe('Seed generator (e2e)', () => {
  const adminUrl = loadEnv().DATABASE_URL;
  let app: INestApplicationContext;
  let db: Database;
  let first: SeedSummary;

  const withoutTime = ({ elapsedMs: _elapsed, ...rest }: SeedSummary) => rest;

  beforeAll(async () => {
    const url = await prepareDatabase(adminUrl, DATABASE_NAME);
    app = await NestFactory.createApplicationContext(
      SeedModule.forDatabase(url),
      { logger: ['warn', 'fatal'] },
    );
    db = app.get<Database>(DATABASE, { strict: false });
    first = (
      await runSeed(app, db, { profile: 'tiny', seed: SEED, today: TODAY })
    ).summary;
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await dropDatabase(adminUrl, DATABASE_NAME);
  }, 60_000);

  it('passes every invariant', async () => {
    const results = await checkInvariants(db);
    expect(results.length).toBeGreaterThan(10);
    const failed = results.filter((r) => r.violations > 0);
    expect(
      failed,
      failed.map((r) => `${r.name}: ${JSON.stringify(r.samples)}`).join('\n'),
    ).toEqual([]);
  });

  it('creates the master data of the profile', () => {
    expect(first.locations).toEqual({ warehouses: 1, stores: 2 });
    expect(first.staff).toBe(1 + 2 + 1);
    expect(first.suppliers).toBe(3);
    expect(first.products).toBeGreaterThan(10);
    expect(first.variants).toBeGreaterThan(30);
    expect(first.kits.stocked).toBeGreaterThan(0);
    expect(first.kits.madeToOrder).toBeGreaterThan(0);
  });

  it('simulates receipts, transfers, write-offs and counts', () => {
    expect(first.receipts.posted).toBeGreaterThan(0);
    expect(first.transfers.closed).toBeGreaterThan(0);
    // Losses, and the last week's ones still wait for review.
    expect(first.transfersWithLoss).toBeGreaterThan(0);
    expect(first.transfers.shipped).toBeGreaterThan(0);
    expect(first.wiltedWithBatch).toBeGreaterThan(0);
    expect(first.writeOffs.posted).toBeGreaterThan(0);
    expect(first.counts.posted).toBeGreaterThan(0);
    expect(first.movements.count_adjustment).toBeGreaterThan(0);
    expect(first.movements.transfer_loss).toBeGreaterThan(0);
    expect(first.batches).toBeGreaterThan(0);
  });

  it('refuses a second run without a reset (the CLI guard)', async () => {
    expect((await nonEmptyTables(db)).length).toBeGreaterThan(0);
  });

  it('gives the same counts for the same seed after a reset', async () => {
    await resetBusinessData(db);
    expect(await nonEmptyTables(db)).toEqual([]);
    const { summary: second } = await runSeed(app, db, {
      profile: 'tiny',
      seed: SEED,
      today: TODAY,
    });
    expect(withoutTime(second)).toEqual(withoutTime(first));
    const failed = (await checkInvariants(db)).filter((r) => r.violations > 0);
    expect(failed).toEqual([]);
  }, 180_000);

  it('gives every product one photo whose URL serves', async () => {
    const result = await db.execute<{ id: string; photos: string }>(sql`
      select p.id, count(m.id) as photos from products p
      left join product_media m on m.product_id = p.id
      group by p.id
    `);
    expect(result.rows.length).toBeGreaterThan(10);
    expect(result.rows.filter((r) => Number(r.photos) !== 1)).toEqual([]);

    const keys = await mediaStorageKeys(db);
    const storage = app.get(ObjectStorage, { strict: false });
    const sample = [keys[0], keys[keys.length - 1]];
    for (const key of sample) {
      const response = await fetch(storage.publicUrl(key));
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/webp');
    }
  });

  it('removes the objects of the old rows on a reset', async () => {
    const keys = await mediaStorageKeys(db);
    const storage = app.get(ObjectStorage, { strict: false });
    expect(keys.length).toBeGreaterThan(0);

    // The steps of `db:seed --reset`: objects first, then the rows.
    await storage.deleteMany(keys);
    await resetBusinessData(db);

    for (const key of [keys[0], keys[keys.length - 1]]) {
      expect((await fetch(storage.publicUrl(key))).status).not.toBe(200);
    }
    // Seed again so the tests below (and the cleanup) find the data.
    await runSeed(app, db, { profile: 'tiny', seed: SEED, today: TODAY });
    expect((await mediaStorageKeys(db)).length).toBeGreaterThan(0);
  }, 180_000);

  it('posts a count at a warehouse (the 1st of the month)', async () => {
    const result = await db.execute<{ n: string }>(sql`
      select count(*) as n from stock_counts c
      join locations l on l.id = c.location_id
      where c.status = 'posted' and l.kind = 'warehouse'
    `);
    expect(Number(result.rows[0].n)).toBeGreaterThan(0);
  });

  it('leaves no row stamped with the real time', async () => {
    const result = await db.execute<{ latest: Date | string }>(sql`
      select greatest(
        (select max(created_at) from stock_movements),
        (select max(created_at) from stock_batches),
        (select max(created_at) from stock_batch_consumptions),
        (select max(created_at) from goods_receipts),
        (select max(created_at) from write_offs),
        (select max(created_at) from stock_counts),
        (select max(created_at) from stock_transfers),
        (select max(updated_at) from location_stocks)
      ) as latest
    `);
    expect(new Date(result.rows[0].latest).getTime()).toBeLessThan(
      TODAY.getTime(),
    );
  });

  describe('invariants catch corruption', () => {
    class Rollback extends Error {}

    /** Corrupts the data in a transaction, checks inside it, rolls back. */
    const violatedBy = async (corrupt: SQL): Promise<string[]> => {
      let violated: string[] = [];
      await db
        .transaction(async (tx) => {
          await tx.execute(corrupt);
          violated = (await checkInvariants(tx))
            .filter((r) => r.violations > 0)
            .map((r) => r.name);
          throw new Rollback();
        })
        .catch((err: unknown) => {
          if (!(err instanceof Rollback)) throw err;
        });
      return violated;
    };

    it('stock changed without a movement', async () => {
      const violated = await violatedBy(sql`
        update location_stocks set physical_qty = physical_qty + 1
        where id = (select id from location_stocks limit 1)
      `);
      expect(violated).toContain('stock_equals_ledger');
      expect(violated).toContain('batches_equal_stock');
    });

    it('a batch that lost pieces without a consumption', async () => {
      expect(
        await violatedBy(sql`
          update stock_batches set qty_remaining = qty_remaining - 1
          where id = (select id from stock_batches where qty_remaining > 0 limit 1)
        `),
      ).toContain('batch_remaining_equals_consumptions');
    });

    it('a removing movement not covered by consumptions', async () => {
      expect(
        await violatedBy(sql`
          delete from stock_batch_consumptions
          where ctid = (select ctid from stock_batch_consumptions limit 1)
        `),
      ).toContain('movements_match_batches');
    });

    it('a movement far from the time of its document', async () => {
      expect(
        await violatedBy(sql`
          update stock_movements set created_at = created_at - interval '2 days'
          where id = (select id from stock_movements limit 1)
        `),
      ).toContain('ledger_times_match_documents');
    });

    it('a document posted before it was created', async () => {
      expect(
        await violatedBy(sql`
          update write_offs set posted_at = created_at - interval '1 day'
          where id = (select id from write_offs where status = 'posted' limit 1)
        `),
      ).toContain('document_times_ordered');
    });

    it('a price on a master that is not sold', async () => {
      expect(
        await violatedBy(sql`
          insert into prices (id, variant_id, amount)
          select gen_random_uuid(), v.id, 1000
          from product_variants v
          where v.is_master and v.deleted_at is null
            and exists (
              select 1 from product_variants o
              where o.product_id = v.product_id and not o.is_master
                and o.deleted_at is null
            )
          limit 1
        `),
      ).toContain('prices_only_on_sellable');
    });

    it('leaves the data valid after the rollbacks', async () => {
      const failed = (await checkInvariants(db)).filter(
        (r) => r.violations > 0,
      );
      expect(failed).toEqual([]);
    });
  });
});
