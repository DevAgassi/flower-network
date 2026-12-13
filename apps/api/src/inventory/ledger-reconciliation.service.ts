import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Counter, Gauge, Registry } from '@prometheus-io/client';
import { desc, inArray, sql } from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import { runDataChecks } from '../database/data-checks.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import {
  stockReconciliations,
  type StockReconciliation,
  type StockReconciliationCheck,
} from './inventory.schema.js';
import { LEDGER_CHECKS } from './ledger-checks.js';

/** Advisory lock held by the running reconciliation, so instances never run it twice at once. */
export const LEDGER_RECONCILIATION_LOCK = 'inventory:ledger-reconciliation';

/** Longest one check may take; a check that hits it fails the run. */
export const LEDGER_CHECK_TIMEOUT_MS = 10 * 60_000;

/** Longest stored error text, the length of `stock_reconciliations.error`. */
const ERROR_LENGTH = 1000;

const CHECK_NAMES: ReadonlySet<string> = new Set(
  LEDGER_CHECKS.map((check) => check.name),
);

export type ReconciliationResult =
  /** Another instance holds the lock: nothing ran, nothing was written. */
  | { status: 'skipped' }
  | {
      status: 'clean' | 'mismatch' | 'failed';
      /** The `stock_reconciliations` row; null when even that write failed. */
      id: string | null;
      checks: StockReconciliationCheck[];
    };

/**
 * Nightly reconciliation of the stock ledger (INV-08). Runs the ledger checks
 * (`LEDGER_CHECKS`: `location_stocks` against the sum of movements, the
 * `qty_after` chain, batches, reservations) over one snapshot, records the
 * run in `stock_reconciliations`, logs every broken check and exposes the
 * last completed run as metrics. It never repairs data: a mismatch is a bug
 * to investigate (docs/modules/inventory/ledger.md#reconciliation).
 *
 * Runs where the outbox relay runs, like the other sweeps; an advisory lock
 * keeps two instances from running at once.
 */
@Injectable()
export class LedgerReconciliation implements OnModuleInit {
  private readonly logger = new Logger(LedgerReconciliation.name);
  private readonly runs: Counter<'result'>;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly config: AppConfigService,
    private readonly registry: Registry,
  ) {
    this.runs = new Counter({
      name: 'inventory_ledger_reconciliations_total',
      help: 'Ledger reconciliation runs by result (clean, mismatch, failed, skipped)',
      labelNames: ['result'],
      registers: [registry],
    });
    // Every result exported from the start, so `increase()` sees the first run.
    for (const result of ['clean', 'mismatch', 'failed', 'skipped']) {
      this.runs.inc({ result }, 0);
    }
  }

  onModuleInit(): void {
    // Gauges read the table, so every instance would report the same numbers:
    // only where the relay (and this job) runs, like the outbox backlog gauges.
    if (this.config.get('OUTBOX_RELAY', { infer: true }) === 'on') {
      this.registerGauges();
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_4AM, {
    name: 'inventory-ledger-reconciliation',
  })
  async run(): Promise<ReconciliationResult | null> {
    if (this.config.get('OUTBOX_RELAY', { infer: true }) === 'off') return null;
    return this.reconcile();
  }

  /**
   * One run. The checks and the insert of their result share a `repeatable
   * read` transaction: every check sees the same snapshot, and stock and
   * movements commit together, so a sale running meanwhile cannot show up as
   * a mismatch. A failure is recorded as a `failed` run and never thrown.
   */
  async reconcile(): Promise<ReconciliationResult> {
    const startedAt = new Date();
    let result: ReconciliationResult;
    try {
      result = await this.db.transaction(
        async (tx): Promise<ReconciliationResult> => {
          const lock = await tx.execute<{ locked: boolean }>(
            sql`select pg_try_advisory_xact_lock(hashtextextended(${LEDGER_RECONCILIATION_LOCK}::text, 0)) as locked`,
          );
          if (!lock.rows[0]?.locked) return { status: 'skipped' };
          await tx.execute(
            sql.raw(`set local statement_timeout = ${LEDGER_CHECK_TIMEOUT_MS}`),
          );
          const checks = await this.inspect(tx);
          const status = checks.some((check) => check.violations > 0)
            ? 'mismatch'
            : 'clean';
          const [row] = await tx
            .insert(stockReconciliations)
            .values({ status, checks, startedAt, finishedAt: new Date() })
            .returning({ id: stockReconciliations.id });
          return { status, id: row!.id, checks };
        },
        { isolationLevel: 'repeatable read' },
      );
    } catch (err) {
      const error = (err instanceof Error ? err.message : String(err)).slice(
        0,
        ERROR_LENGTH,
      );
      this.logger.error(`Ledger reconciliation failed: ${error}`);
      this.runs.inc({ result: 'failed' });
      let id: string | null = null;
      try {
        const [row] = await this.db
          .insert(stockReconciliations)
          .values({
            status: 'failed',
            error,
            startedAt,
            finishedAt: new Date(),
          })
          .returning({ id: stockReconciliations.id });
        id = row!.id;
      } catch (writeErr) {
        this.logger.error(
          `Could not record the failed ledger reconciliation: ${writeErr instanceof Error ? writeErr.message : String(writeErr)}`,
        );
      }
      return { status: 'failed', id, checks: [] };
    }
    // Outside the try: the run is committed, a logging problem is not a failed run.
    this.report(result, startedAt);
    return result;
  }

  /** Runs the ledger checks on `tx` and returns each with its violations; read-only. */
  async inspect(
    tx: Database | Transaction,
  ): Promise<StockReconciliationCheck[]> {
    const results = await runDataChecks(tx, LEDGER_CHECKS);
    return results.map(({ name, violations, samples }) => ({
      name,
      violations,
      samples,
    }));
  }

  private report(result: ReconciliationResult, startedAt: Date): void {
    this.runs.inc({ result: result.status });
    if (result.status === 'skipped') {
      this.logger.log(
        'Ledger reconciliation skipped: another instance runs it',
      );
      return;
    }
    const seconds = ((Date.now() - startedAt.getTime()) / 1000).toFixed(1);
    if (result.status === 'clean') {
      this.logger.log(`Ledger reconciliation clean in ${seconds}s`);
      return;
    }
    // Samples hold ids and quantities only, no personal data.
    for (const check of result.checks) {
      if (check.violations === 0) continue;
      this.logger.error(
        `Ledger check ${check.name} failed: ${check.violations} rows, e.g. ${JSON.stringify(check.samples)}`,
      );
    }
    this.logger.error(
      `Ledger reconciliation found mismatches in ${seconds}s (run ${result.id})`,
    );
  }

  /** Gauges of the last completed run, read from the table on scrape. */
  private registerGauges(): void {
    const db = this.db;
    // One query per scrape, shared by both gauges.
    let pending: Promise<StockReconciliation | undefined> | undefined;
    const lastCompleted = () => {
      pending ??= db
        .select()
        .from(stockReconciliations)
        .where(inArray(stockReconciliations.status, ['clean', 'mismatch']))
        .orderBy(desc(stockReconciliations.id))
        .limit(1)
        .then((rows) => rows[0])
        .finally(() => {
          pending = undefined;
        });
      return pending;
    };
    // A failed read keeps the last values read: an empty gauge would resolve a
    // firing mismatch alert while the database is unreachable. Logged once per
    // streak of failures, not on every scrape.
    const logger = this.logger;
    let last: StockReconciliation | undefined;
    let failing = false;
    const read = async () => {
      try {
        last = await lastCompleted();
        failing = false;
      } catch (err) {
        if (!failing) {
          logger.warn(
            `Could not read the last ledger reconciliation for metrics: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        failing = true;
      }
      return last;
    };
    new Gauge({
      name: 'inventory_ledger_mismatches',
      help: 'Rows that break each ledger check at the last completed reconciliation',
      labelNames: ['check'],
      registers: [this.registry],
      async collect() {
        const run = await read();
        this.reset();
        for (const check of run?.checks ?? []) {
          // Label values only from the fixed set of checks.
          if (CHECK_NAMES.has(check.name)) {
            this.set({ check: check.name }, check.violations);
          }
        }
      },
    });
    new Gauge({
      name: 'inventory_ledger_reconciliation_last_completed_timestamp_seconds',
      help: 'When the last completed ledger reconciliation finished (Unix time)',
      registers: [this.registry],
      async collect() {
        const run = await read();
        this.reset();
        if (run) this.set(run.finishedAt.getTime() / 1000);
      },
    });
  }
}
