import { parseArgs } from 'node:util';
import { drizzle } from 'drizzle-orm/node-postgres';
import { runOrExit } from '../bootstrap.js';
import { loadEnv } from '../config/env-files.js';
import { createPool } from '../database/database.module.js';
import { checkInvariants } from './invariants.js';
import { withDatabase } from './target-database.js';

/**
 * Read-only invariant checker (`pnpm db:verify`): prints pass or fail per
 * check with up to five sample rows and exits 1 when anything is violated.
 */
await runOrExit(async () => {
  const { values } = parseArgs({ options: { database: { type: 'string' } } });
  const env = loadEnv();
  const url = values.database
    ? withDatabase(env.DATABASE_URL, values.database)
    : env.DATABASE_URL;
  const pool = createPool(url, 1);
  try {
    const results = await checkInvariants(drizzle({ client: pool }));
    for (const result of results) {
      if (!result.violations) {
        console.log(`✓ ${result.name}`);
        continue;
      }
      console.log(`✗ ${result.name} — ${result.violations} violations`);
      console.log(`  ${result.description}`);
      for (const row of result.samples) {
        console.log(
          `  ${JSON.stringify(row, (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v))}`,
        );
      }
    }
    const failed = results.filter((r) => r.violations);
    if (failed.length) {
      throw new Error(
        `${failed.length} of ${results.length} checks failed: ${failed.map((r) => r.name).join(', ')}`,
      );
    }
    console.log(`\nAll ${results.length} checks passed`);
  } finally {
    await pool.end();
  }
});
