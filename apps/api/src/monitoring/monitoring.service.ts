import { Inject, Injectable } from '@nestjs/common';
import { OutboxRelay } from '@nestjs/outbox';
import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { AppConfigService } from '../config/app-config.module.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { REDIS } from '../redis/redis.module.js';
import { ObjectStorage } from '../storage/object-storage.js';
import type {
  MetricsRange,
  MonitoredServiceDto,
  MonitoringMailDto,
  MonitoringMetricsDto,
  MonitoringServicesDto,
} from './monitoring.contract.js';
import {
  chartQueries,
  gridValues,
  parseAlerts,
  parseTargets,
  TARGET_HISTORY_QUERIES,
  timeGrid,
} from './prometheus.js';

/** A service that does not answer in this time is down. */
const PROBE_TIMEOUT_MS = 3_000;
/** Range queries of a week read more than a probe does. */
const QUERY_TIMEOUT_MS = 8_000;
const MAIL_LIMIT = 10;

const mailpitSchema = z.object({
  total: z.number().int(),
  messages: z.array(
    z.object({
      ID: z.string(),
      Subject: z.string(),
      Created: z.iso.datetime({ offset: true }),
      To: z.array(z.object({ Address: z.string() })).nullable(),
    }),
  ),
});

/** Web services: the variable with the address and the path of the probe. */
const WEB_SERVICES = [
  { id: 'prometheus', key: 'PROMETHEUS_URL', path: '/-/ready' },
  { id: 'grafana', key: 'GRAFANA_URL', path: '/api/health' },
  { id: 'jaeger', key: 'JAEGER_URL', path: '/' },
  { id: 'mailpit', key: 'MAILPIT_URL', path: '/readyz' },
  { id: 'pgadmin', key: 'PGADMIN_URL', path: '/misc/ping' },
] as const;

/**
 * What the monitoring page of the admin shows (PLT-23): the API asks the
 * services, so they stay closed to the browser. A service that is down is an
 * answer here, never an error of the request.
 */
@Injectable()
export class Monitoring {
  constructor(
    private readonly config: AppConfigService,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly outboxRelay: OutboxRelay,
    private readonly storage: ObjectStorage,
  ) {}

  async services(): Promise<MonitoringServicesDto> {
    const web = WEB_SERVICES.flatMap(({ id, key, path }) => {
      const base = this.config.get(key, { infer: true });
      if (!base) return [];
      return this.check(id, this.link(base), async (signal) => {
        const response = await fetch(`${base}${path}`, { signal });
        await response.body?.cancel();
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      });
    });
    const services = await Promise.all([
      this.check('database', null, () => this.db.execute(sql`select 1`)),
      this.check('redis', null, () => this.redis.ping()),
      this.check('outbox', null, () => this.outboxRelay.stats()),
      this.check(
        'storage',
        this.link(this.config.get('S3_CONSOLE_URL', { infer: true })),
        (signal) => this.storage.ping(signal),
      ),
      ...web,
    ]);
    return { checkedAt: new Date().toISOString(), services };
  }

  async metrics(range: MetricsRange): Promise<MonitoringMetricsDto> {
    const nothing = { times: [], charts: [], targets: [], alerts: [] };
    const base = this.config.get('PROMETHEUS_URL', { infer: true });
    if (!base) return { status: 'not_configured', ...nothing };
    const grid = timeGrid(range, Date.now());
    const get = (path: string, params: Record<string, string>) =>
      getJson(
        `${base}/api/v1/${path}?${new URLSearchParams(params)}`,
        QUERY_TIMEOUT_MS,
      );
    try {
      const history = (query: string) => get('query', { query });
      const [charts, targets, lastUp, lastDown, first, alerts] =
        await Promise.all([
          Promise.all(
            chartQueries(grid.step).map(async ({ id, unit, series }) => ({
              id,
              unit,
              series: await Promise.all(
                series.map(async ({ id: seriesId, query }) => ({
                  id: seriesId,
                  values: gridValues(
                    await get('query_range', {
                      query,
                      start: String(grid.start),
                      end: String(grid.end),
                      step: String(grid.step),
                    }),
                    grid,
                  ),
                })),
              ),
            })),
          ),
          get('targets', { state: 'active' }),
          history(TARGET_HISTORY_QUERIES.lastUp),
          history(TARGET_HISTORY_QUERIES.lastDown),
          history(TARGET_HISTORY_QUERIES.first),
          get('rules', { type: 'alert' }).then(parseAlerts),
        ]);
      return {
        status: 'ok',
        times: grid.times,
        charts,
        targets: parseTargets(targets, { lastUp, lastDown, first }),
        alerts,
      };
    } catch {
      return { status: 'unavailable', ...nothing };
    }
  }

  async mail(): Promise<MonitoringMailDto> {
    const base = this.config.get('MAILPIT_URL', { infer: true });
    if (!base) return { status: 'not_configured', total: 0, messages: [] };
    try {
      const { total, messages } = mailpitSchema.parse(
        await getJson(
          `${base}/api/v1/messages?limit=${MAIL_LIMIT}`,
          PROBE_TIMEOUT_MS,
        ),
      );
      return {
        status: 'ok',
        total,
        messages: messages.map(({ ID, Subject, Created, To }) => ({
          id: ID,
          subject: Subject,
          to: (To ?? []).map(({ Address }) => Address),
          createdAt: Created,
          url: this.link(`${base}/view/${encodeURIComponent(ID)}`),
        })),
      };
    } catch {
      return { status: 'unavailable', total: 0, messages: [] };
    }
  }

  /**
   * The sign-in to show beside a link, for the containers of `compose.yaml`
   * only: never in production, never of a service on another computer (a real
   * S3 may be configured during development).
   */
  private login(id: MonitoredServiceDto['id']): MonitoredServiceDto['login'] {
    if (this.config.get('NODE_ENV', { infer: true }) === 'production') {
      return null;
    }
    const [address, user, password] =
      id === 'grafana'
        ? [
            this.config.get('GRAFANA_URL', { infer: true }),
            this.config.get('GRAFANA_ADMIN_USER', { infer: true }),
            this.config.get('GRAFANA_ADMIN_PASSWORD', { infer: true }),
          ]
        : id === 'storage'
          ? [
              this.config.get('S3_ENDPOINT', { infer: true }),
              this.config.get('S3_ACCESS_KEY', { infer: true }),
              this.config.get('S3_SECRET_KEY', { infer: true }),
            ]
          : [];
    if (!address || !user || !password || !isThisComputer(address)) return null;
    return { user, password };
  }

  /**
   * The address for the browser. In production the API reaches the services
   * by names inside the Docker network, which mean nothing to a browser.
   */
  private link(url: string | undefined): string | null {
    if (this.config.get('NODE_ENV', { infer: true }) === 'production') {
      return null;
    }
    return url ?? null;
  }

  private async check(
    id: MonitoredServiceDto['id'],
    url: string | null,
    probe: (signal: AbortSignal) => Promise<unknown>,
  ): Promise<MonitoredServiceDto> {
    const login = this.login(id);
    const started = performance.now();
    const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
    try {
      // Not every client takes a signal, so the wait itself is limited too.
      await Promise.race([
        probe(signal),
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('timeout')));
        }),
      ]);
      const responseMs = Math.round(performance.now() - started);
      return { id, status: 'up', responseMs, url, login };
    } catch {
      return { id, status: 'down', responseMs: null, url, login };
    }
  }
}

function isThisComputer(url: string): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
}

async function getJson(url: string, timeoutMs: number): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}
