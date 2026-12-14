import { Registry } from '@prometheus-io/client';
import { describe, expect, it, vi } from 'vitest';
import type { AppConfigService } from '../config/app-config.module.js';
import type { Database } from '../database/database.module.js';
import { AnalyticsRefresher } from './analytics-refresher.service.js';

const config = (relay: 'on' | 'off') =>
  ({ get: () => relay }) as unknown as AppConfigService;

const dbWith = (transaction: () => Promise<unknown>) => {
  const spy = vi.fn(transaction);
  return { db: { transaction: spy } as unknown as Database, spy };
};

const counter = async (registry: Registry, result: string) =>
  (await registry.metrics()).match(
    new RegExp(`analytics_view_refreshes_total\\{result="${result}"\\} (\\d+)`),
  )?.[1];

describe('AnalyticsRefresher', () => {
  it('does not run where the outbox relay is off', async () => {
    const { db, spy } = dbWith(() => Promise.resolve({ status: 'refreshed' }));
    const refresher = new AnalyticsRefresher(db, config('off'), new Registry());
    expect(await refresher.run()).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('runs the scheduled refresh where the relay is on', async () => {
    const registry = new Registry();
    const { db } = dbWith(() =>
      Promise.resolve({
        status: 'refreshed',
        views: [{ view: 'mv_daily_location_sales', durationMs: 12 }],
      }),
    );
    const refresher = new AnalyticsRefresher(db, config('on'), registry);
    expect(await refresher.run()).toMatchObject({ status: 'refreshed' });
    expect(await counter(registry, 'refreshed')).toBe('1');
    expect(await registry.metrics()).toContain(
      'analytics_view_refresh_duration_seconds_count{view="mv_daily_location_sales"} 1',
    );
  });

  it('counts a skipped run and does not wait when not asked to', async () => {
    const registry = new Registry();
    const { db, spy } = dbWith(() => Promise.resolve({ status: 'skipped' }));
    const refresher = new AnalyticsRefresher(db, config('on'), registry);
    expect(await refresher.refresh({ wait: false })).toEqual({
      status: 'skipped',
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await counter(registry, 'skipped')).toBe('1');
  });

  it('returns a database error as failed instead of throwing it', async () => {
    const registry = new Registry();
    const refresher = new AnalyticsRefresher(
      dbWith(() => Promise.reject(new Error('connection refused'))).db,
      config('on'),
      registry,
    );
    expect(await refresher.refresh({ wait: true })).toEqual({
      status: 'failed',
      error: 'connection refused',
    });
    expect(await counter(registry, 'failed')).toBe('1');
    expect(await counter(registry, 'refreshed')).toBe('0');
  });
});
