import { z } from 'zod';
import type {
  MetricsRange,
  MonitoringMetricsDto,
} from './monitoring.contract.js';

type Chart = MonitoringMetricsDto['charts'][number];
type SeriesId = Chart['series'][number]['id'];
type Alert = MonitoringMetricsDto['alerts'][number];

/** Length of a period and the distance between its points, in seconds. */
export const RANGES: Record<MetricsRange, { length: number; step: number }> = {
  '1h': { length: 3600, step: 30 },
  '6h': { length: 6 * 3600, step: 180 },
  '24h': { length: 24 * 3600, step: 720 },
  '7d': { length: 7 * 24 * 3600, step: 3600 },
};

/** Four scrapes (every 15 s): a shorter window may hold one sample, no rate. */
const MIN_RATE_WINDOW = 60;

export interface ChartQuery {
  id: Chart['id'];
  unit: Chart['unit'];
  series: { id: SeriesId; query: string }[];
}

/**
 * The PromQL of every chart. Fixed here: the client chooses only the period.
 * The same figures as the Grafana dashboard `api-overview.json`.
 */
export function chartQueries(step: number): ChartQuery[] {
  const window = `${Math.max(step, MIN_RATE_WINDOW)}s`;
  const requests = `sum(rate(http_request_duration_seconds_count{job="api"}[${window}]))`;
  const failed = `sum(rate(http_request_duration_seconds_count{job="api",status=~"5.."}[${window}]))`;
  const latency = (quantile: number) =>
    `histogram_quantile(${quantile}, sum by (le) (rate(http_request_duration_seconds_bucket{job="api"}[${window}])))`;
  const perProcess = (metric: string) =>
    (['api', 'worker'] as const).map((job) => ({
      id: job,
      query: `max(${metric}{job="${job}"})`,
    }));
  return [
    {
      id: 'requests',
      unit: 'per_second',
      series: [{ id: 'total', query: requests }],
    },
    {
      id: 'errors',
      unit: 'ratio',
      series: [
        {
          id: 'total',
          query: `(${failed} or vector(0)) / clamp_min(${requests}, 1e-9)`,
        },
      ],
    },
    {
      id: 'latency',
      unit: 'seconds',
      series: [
        { id: 'p50', query: latency(0.5) },
        { id: 'p95', query: latency(0.95) },
      ],
    },
    {
      id: 'outbox',
      unit: 'count',
      series: [
        { id: 'pending', query: 'max(outbox_messages_pending)' },
        { id: 'dead_letters', query: 'max(outbox_dead_letters)' },
      ],
    },
    {
      id: 'memory',
      unit: 'bytes',
      series: perProcess('process_resident_memory_bytes'),
    },
    {
      id: 'event_loop',
      unit: 'seconds',
      series: perProcess('nodejs_eventloop_lag_p99_seconds'),
    },
  ];
}

export interface TimeGrid {
  start: number;
  end: number;
  step: number;
  times: string[];
}

/** Moments of a period ending at `now` (ms), on whole steps. */
export function timeGrid(range: MetricsRange, now: number): TimeGrid {
  const { length, step } = RANGES[range];
  const end = Math.floor(now / 1000 / step) * step;
  const start = end - length;
  const times = Array.from({ length: length / step + 1 }, (_, i) =>
    new Date((start + i * step) * 1000).toISOString(),
  );
  return { start, end, step, times };
}

const matrixSchema = z.object({
  data: z.object({
    result: z.array(
      z.object({ values: z.array(z.tuple([z.number(), z.string()])) }),
    ),
  }),
});

/**
 * Values of a range query on the grid. Prometheus leaves out moments without
 * data, and a quantile of nothing is NaN: both are null, never zero.
 */
export function gridValues(body: unknown, grid: TimeGrid): (number | null)[] {
  const values = grid.times.map((): number | null => null);
  // Every query aggregates into at most one series.
  const [series] = matrixSchema.parse(body).data.result;
  for (const [time, text] of series?.values ?? []) {
    const index = Math.round((time - grid.start) / grid.step);
    const value = Number(text);
    if (index >= 0 && index < values.length && Number.isFinite(value)) {
      values[index] = value;
    }
  }
  return values;
}

const targetsSchema = z.object({
  data: z.object({
    activeTargets: z.array(
      z.object({
        labels: z.object({ job: z.string() }),
        health: z.enum(['up', 'down', 'unknown']),
        lastScrape: z.string(),
      }),
    ),
  }),
});

export function parseTargets(body: unknown): MonitoringMetricsDto['targets'] {
  return targetsSchema
    .parse(body)
    .data.activeTargets.map(({ labels, health, lastScrape }) => ({
      job: labels.job,
      status: health,
      lastScrapeAt: toIso(lastScrape),
    }))
    .sort((a, b) => a.job.localeCompare(b.job));
}

const rulesSchema = z.object({
  data: z.object({
    groups: z.array(
      z.object({
        rules: z.array(
          z.object({
            name: z.string(),
            state: z.enum(['inactive', 'pending', 'firing']).optional(),
            labels: z.record(z.string(), z.string()).optional(),
            annotations: z.record(z.string(), z.string()).optional(),
            alerts: z
              .array(
                z.object({
                  activeAt: z.string().optional(),
                  annotations: z.record(z.string(), z.string()).optional(),
                }),
              )
              .optional(),
          }),
        ),
      }),
    ),
  }),
});

const STATE_ORDER = { firing: 0, pending: 1, inactive: 2 };

/** Alert rules, firing first. The summary of an active alert is filled in. */
export function parseAlerts(body: unknown): Alert[] {
  return rulesSchema
    .parse(body)
    .data.groups.flatMap((group) => group.rules)
    .map((rule): Alert => {
      const active = rule.alerts?.[0];
      return {
        name: rule.name,
        // Absent until the first evaluation of the rule.
        state: rule.state ?? 'inactive',
        severity: rule.labels?.severity ?? null,
        summary:
          active?.annotations?.summary ??
          // `{{ $labels.check }}` has no value while the rule is quiet.
          rule.annotations?.summary?.replace(/\{\{.*?\}\}/g, '…') ??
          null,
        activeAt: active?.activeAt ? toIso(active.activeAt) : null,
      };
    })
    .sort(
      (a, b) =>
        STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
        a.name.localeCompare(b.name),
    );
}

/** Prometheus writes nanoseconds, and year 1 for "never". */
function toIso(time: string): string | null {
  const ms = Date.parse(time);
  return Number.isNaN(ms) || ms <= 0 ? null : new Date(ms).toISOString();
}
