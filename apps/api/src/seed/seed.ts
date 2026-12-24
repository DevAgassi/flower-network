import { parseArgs } from 'node:util';
import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { runOrExit } from '../bootstrap.js';
import { AppConfigService } from '../config/app-config.module.js';
import { loadEnv } from '../config/env-files.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { assertCanSeed } from './guards.js';
import { isProfileName, PROFILES } from './profiles.js';
import {
  areJobsRunning,
  mediaStorageKeys,
  nonEmptyTables,
  resetBusinessData,
  SEED_STAFF_DOMAIN,
} from './reset.js';
import { runSeed, type SeedSummary } from './seed-runner.js';
import { SeedModule } from './seed.module.js';
import { prepareDatabase } from './target-database.js';

/**
 * Every service logs each document it creates: thousands of lines at volume.
 * Info lines are kept for the seed's own progress only; warnings and errors
 * from everything else still show.
 */
class SeedLogger extends ConsoleLogger {
  override log(message: unknown, ...optionalParams: unknown[]): void {
    if (optionalParams.at(-1) === 'Seed') super.log(message, ...optionalParams);
  }
}

const USAGE = `Usage: pnpm db:seed [--profile ${Object.keys(PROFILES).join('|')}] [--seed <int>] [--days <int>] [--reset] [--database <name>]`;

function integer(name: string, value: string | undefined, min: number) {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min) {
    throw new Error(`--${name} must be an integer >= ${min}\n${USAGE}`);
  }
  return parsed;
}

function printSummary(summary: SeedSummary): void {
  const byStatus = (counts: Record<string, number>) =>
    Object.entries(counts)
      .map(([status, n]) => `${n} ${status}`)
      .join(', ') || '0';
  const rows: [string, string][] = [
    [
      'locations',
      `${summary.locations.warehouses} warehouses, ${summary.locations.stores} stores`,
    ],
    ['staff', String(summary.staff)],
    ['customers', String(summary.customers)],
    ['suppliers', String(summary.suppliers)],
    ['products', String(summary.products)],
    ['variants', String(summary.variants)],
    [
      'kits',
      `${summary.kits.stocked} stocked, ${summary.kits.madeToOrder} made to order`,
    ],
    ['goods receipts', byStatus(summary.receipts)],
    [
      'transfers',
      `${byStatus(summary.transfers)} (${summary.transfersWithLoss} with a loss)`,
    ],
    [
      'write-offs',
      `${byStatus(summary.writeOffs)} (${summary.wiltedWithBatch} wilted lines)`,
    ],
    ['assemblies', byStatus(summary.assemblies)],
    ['stock counts', byStatus(summary.counts)],
    ['orders', byStatus(summary.orders)],
    ['online orders', byStatus(summary.onlineOrders)],
    ['movements', byStatus(summary.movements)],
    ['batches', String(summary.batches)],
    ['elapsed', `${(summary.elapsedMs / 1000).toFixed(1)} s`],
  ];
  const width = Math.max(...rows.map(([name]) => name.length));
  for (const [name, value] of rows) {
    console.log(`${name.padEnd(width)}  ${value}`);
  }
}

/**
 * Generates a seeded network with a simulated history
 * (`pnpm db:seed`, docs/modules/platform/seed-data.md). Dev tool: refuses to
 * run in production and on a database that already holds business data
 * unless `--reset` is given.
 */
await runOrExit(async () => {
  const { values } = parseArgs({
    options: {
      profile: { type: 'string', default: 'demo' },
      seed: { type: 'string' },
      days: { type: 'string' },
      reset: { type: 'boolean', default: false },
      database: { type: 'string' },
    },
  });
  if (!isProfileName(values.profile)) {
    throw new Error(`Unknown profile: ${values.profile}\n${USAGE}`);
  }
  const seed = integer('seed', values.seed, 0) ?? 42;
  const days = integer('days', values.days, 1);

  const env = loadEnv();
  assertCanSeed({
    nodeEnv: env.NODE_ENV,
    filledTables: [],
    reset: values.reset,
  });
  const url = values.database
    ? await prepareDatabase(env.DATABASE_URL, values.database)
    : env.DATABASE_URL;

  const app = await NestFactory.createApplicationContext(
    SeedModule.forDatabase(url),
    {
      abortOnError: false,
      logger: new SeedLogger({ logLevels: ['log', 'warn', 'fatal'] }),
    },
  );
  try {
    const db = app.get<Database>(DATABASE, { strict: false });
    const filled = await nonEmptyTables(db);
    assertCanSeed({
      nodeEnv: env.NODE_ENV,
      filledTables: filled,
      reset: values.reset,
      defaultPaymentProvider: app
        .get(AppConfigService, { strict: false })
        .get('PAYMENT_PROVIDERS', { infer: true })[0],
      jobsRunning: await areJobsRunning(db),
    });
    if (filled.length) {
      const keys = await mediaStorageKeys(db);
      await app.get(ObjectStorage, { strict: false }).deleteMany(keys);
      if (keys.length) console.log(`Deleted ${keys.length} photo objects`);
      await resetBusinessData(db);
      console.log('Business data reset');
    }
    const { summary, staffPassword } = await runSeed(app, db, {
      profile: values.profile,
      seed,
      days,
    });
    printSummary(summary);
    console.log(
      `\nSeeded staff: admin@${SEED_STAFF_DOMAIN}, florist.<n>@${SEED_STAFF_DOMAIN}, courier.<n>@${SEED_STAFF_DOMAIN}\nPassword of all of them (shown once): ${staffPassword}`,
    );
  } finally {
    await app.close();
  }
});
