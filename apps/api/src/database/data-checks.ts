import { sql, type SQL } from 'drizzle-orm';
import type { Database, Transaction } from './database.module.js';

/**
 * A rule the data must always satisfy. `query` selects the rows that break
 * it; an empty result means the rule holds. Used by `db:verify`
 * (seed/invariants.ts) and by jobs that check production data, such as the
 * nightly ledger reconciliation (INV-08).
 */
export interface DataCheck {
  name: string;
  description: string;
  query: SQL;
}

/** Rows of a check's result kept as examples. */
export const DATA_CHECK_SAMPLES = 5;

export interface DataCheckResult {
  name: string;
  description: string;
  violations: number;
  samples: Record<string, unknown>[];
}

/**
 * Runs the checks one by one; read-only. Returns each with its violation
 * count and up to `DATA_CHECK_SAMPLES` sample rows. Run it inside a
 * `repeatable read` transaction when the checks must see one snapshot.
 */
export async function runDataChecks(
  db: Database | Transaction,
  checks: readonly DataCheck[],
): Promise<DataCheckResult[]> {
  const results: DataCheckResult[] = [];
  for (const check of checks) {
    const result = await db.execute<Record<string, unknown>>(sql`
      select count(*) over () as violations, v.*
      from (${check.query}) v
      limit ${DATA_CHECK_SAMPLES}
    `);
    const samples = result.rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).filter(([column]) => column !== 'violations'),
      ),
    );
    results.push({
      name: check.name,
      description: check.description,
      violations: Number(result.rows[0]?.violations ?? 0),
      samples,
    });
  }
  return results;
}
