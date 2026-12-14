import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Counter, Gauge, Histogram, Registry } from '@prometheus-io/client';
import { sql } from 'drizzle-orm';
import { setTimeout as sleep } from 'node:timers/promises';
import { AppConfigService } from '../config/app-config.module.js';
import { DATABASE, type Database } from '../database/database.module.js';
import {
  ANALYTICS_VIEW_NAMES,
  ANALYTICS_VIEWS,
  analyticsViewRefreshes,
} from './analytics.schema.js';

/** Advisory lock held by the running refresh, so instances never refresh twice at once. */
export const ANALYTICS_REFRESH_LOCK = 'analytics:views-refresh';

/** Longest one statement (one view's refresh) may take; a refresh that hits it fails. */
export const ANALYTICS_REFRESH_TIMEOUT_MS = 5 * 60_000;

/** How long an explicit refresh (`wait`) keeps trying to take the lock. */
const WAIT_LIMIT_MS = 10 * 60_000;
const WAIT_POLL_MS = 100;

/** Longest logged error text. */
const ERROR_LENGTH = 1000;

export type AnalyticsRefreshResult =
  /** Another instance holds the lock: nothing ran, nothing was written. */
  | { status: 'skipped' }
  | {
      status: 'refreshed';
      views: { view: string; durationMs: number }[];
    }
  | { status: 'failed'; error: string };

/**
 * Keeps the analytics materialized views current (ANL-01): every 10 minutes
 * one `repeatable read` transaction refreshes all four with `REFRESH …
 * CONCURRENTLY`, so readers are never blocked and see one consistent
 * snapshot, and records the time of each refresh in
 * `analytics_view_refreshes`. Runs where the outbox relay runs, like the other
 * sweeps; an advisory lock keeps two instances from refreshing at once (the
 * scheduled run skips, an explicit `wait` run waits).
 */
@Injectable()
export class AnalyticsRefresher implements OnModuleInit {
  private readonly logger = new Logger(AnalyticsRefresher.name);
  private readonly runs: Counter<'result'>;
  private readonly durations: Histogram<'view'>;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly config: AppConfigService,
    private readonly registry: Registry,
  ) {
    this.runs = new Counter({
      name: 'analytics_view_refreshes_total',
      help: 'Analytics view refreshes by result (refreshed, skipped, failed)',
      labelNames: ['result'],
      registers: [registry],
    });
    // Every result exported from the start, so `increase()` sees the first run.
    for (const result of ['refreshed', 'skipped', 'failed']) {
      this.runs.inc({ result }, 0);
    }
    this.durations = new Histogram({
      name: 'analytics_view_refresh_duration_seconds',
      help: 'Time to refresh one analytics materialized view',
      labelNames: ['view'],
      buckets: [0.05, 0.1, 0.5, 1, 5, 15, 60, 300],
      registers: [registry],
    });
  }

  onModuleInit(): void {
    // The gauge reads the table, so every instance would report the same
    // numbers: only where the relay (and this job) runs.
    if (this.config.get('OUTBOX_RELAY', { infer: true }) === 'on') {
      this.registerGauges();
    }
  }

  @Cron('*/10 * * * *', { name: 'analytics-views-refresh' })
  async run(): Promise<AnalyticsRefreshResult | null> {
    if (this.config.get('OUTBOX_RELAY', { infer: true }) === 'off') return null;
    return this.refresh({ wait: false });
  }

  /**
   * One refresh of every view. `wait: false` returns `skipped` when another
   * run holds the lock; `wait: true` waits for it and then refreshes, so the
   * caller's earlier writes are in the result. Never throws: a failure is
   * logged and returned.
   */
  async refresh(options: { wait: boolean }): Promise<AnalyticsRefreshResult> {
    const startedAt = Date.now();
    let result: AnalyticsRefreshResult;
    try {
      result = await this.attempt();
      // Not a blocking `pg_advisory_xact_lock`: a `repeatable read` snapshot is
      // taken before the wait, so a waiting run would refresh from data older
      // than the moment the caller asked. Every retry starts a new snapshot.
      while (options.wait && result.status === 'skipped') {
        if (Date.now() - startedAt > WAIT_LIMIT_MS) {
          throw new Error('Timed out waiting for another refresh to finish');
        }
        await sleep(WAIT_POLL_MS);
        result = await this.attempt();
      }
    } catch (err) {
      const error = (err instanceof Error ? err.message : String(err)).slice(
        0,
        ERROR_LENGTH,
      );
      this.logger.error(`Analytics views refresh failed: ${error}`);
      this.runs.inc({ result: 'failed' });
      return { status: 'failed', error };
    }
    this.report(result, startedAt);
    return result;
  }

  /** One transaction: lock (try), refresh every view, record the times. */
  private attempt(): Promise<AnalyticsRefreshResult> {
    return this.db.transaction(
      async (tx): Promise<AnalyticsRefreshResult> => {
        const lock = await tx.execute<{ locked: boolean }>(
          sql`select pg_try_advisory_xact_lock(hashtextextended(${ANALYTICS_REFRESH_LOCK}::text, 0)) as locked`,
        );
        if (!lock.rows[0]?.locked) return { status: 'skipped' };
        await tx.execute(
          sql.raw(
            `set local statement_timeout = ${ANALYTICS_REFRESH_TIMEOUT_MS}`,
          ),
        );
        const views: { view: string; durationMs: number }[] = [];
        for (const [index, view] of ANALYTICS_VIEWS.entries()) {
          const name = ANALYTICS_VIEW_NAMES[index]!;
          const started = Date.now();
          await tx.refreshMaterializedView(view).concurrently();
          const durationMs = Date.now() - started;
          // `now()` is the start of this transaction, i.e. the snapshot the
          // views were built from: "data as of" is never later than the data.
          await tx
            .insert(analyticsViewRefreshes)
            .values({
              viewName: name,
              refreshedAt: sql`now()`,
              durationMs,
            })
            .onConflictDoUpdate({
              target: analyticsViewRefreshes.viewName,
              set: { refreshedAt: sql`now()`, durationMs },
            });
          views.push({ view: name, durationMs });
        }
        return { status: 'refreshed', views };
      },
      { isolationLevel: 'repeatable read' },
    );
  }

  private report(result: AnalyticsRefreshResult, startedAt: number): void {
    this.runs.inc({ result: result.status });
    if (result.status === 'skipped') {
      this.logger.log(
        'Analytics views refresh skipped: another instance runs it',
      );
      return;
    }
    if (result.status !== 'refreshed') return;
    for (const { view, durationMs } of result.views) {
      this.durations.observe({ view }, durationMs / 1000);
    }
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    this.logger.log(`Analytics views refreshed in ${seconds}s`);
  }

  /** Time of the last refresh per view, read from the table on scrape. */
  private registerGauges(): void {
    const db = this.db;
    const logger = this.logger;
    // A failed read keeps the last values read: an empty gauge would be
    // reported as "no series" while the database is unreachable. Logged once
    // per streak of failures, not on every scrape.
    let last: { viewName: string; refreshedAt: Date }[] = [];
    let failing = false;
    const read = async () => {
      try {
        last = await db
          .select({
            viewName: analyticsViewRefreshes.viewName,
            refreshedAt: analyticsViewRefreshes.refreshedAt,
          })
          .from(analyticsViewRefreshes);
        failing = false;
      } catch (err) {
        if (!failing) {
          logger.warn(
            `Could not read the analytics view refreshes for metrics: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        failing = true;
      }
      return last;
    };
    const known: ReadonlySet<string> = new Set(ANALYTICS_VIEW_NAMES);
    new Gauge({
      name: 'analytics_views_last_refresh_timestamp_seconds',
      help: 'When each analytics materialized view was last refreshed (Unix time)',
      labelNames: ['view'],
      registers: [this.registry],
      async collect() {
        const rows = await read();
        this.reset();
        for (const row of rows) {
          // Label values only from the fixed set of views.
          if (known.has(row.viewName)) {
            this.set({ view: row.viewName }, row.refreshedAt.getTime() / 1000);
          }
        }
      },
    });
  }
}
