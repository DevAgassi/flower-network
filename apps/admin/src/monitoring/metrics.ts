import type { ApiSchemas } from '@flower/api-client';
import type { ChartRow } from '#/components/charts/chart';

type MonitoringChart = ApiSchemas['MonitoringChart'];
export type MetricUnit = MonitoringChart['unit'];

/** Periods of the charts, as in apps/api/src/monitoring/monitoring.contract.ts. */
export const METRICS_RANGES = ['1h', '6h', '24h', '7d'] as const;
export type MetricsRange = (typeof METRICS_RANGES)[number];

/** Periods longer than this part of a day need the date beside the time. */
export function needsDate(range: MetricsRange): boolean {
  return range === '24h' || range === '7d';
}

/** Whole days, hours and minutes from a moment until `now`. */
export function elapsed(
  since: string,
  now: number,
): { days: number; hours: number; minutes: number } {
  // The clocks of the browser and of the server may differ a little.
  const total = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  return {
    days: Math.floor(total / 1440),
    hours: Math.floor(total / 60) % 24,
    minutes: total % 60,
  };
}

/** Seconds are shown as milliseconds and bytes as megabytes. */
export function displayValue(unit: MetricUnit, value: number): number {
  if (unit === 'seconds') return value * 1_000;
  if (unit === 'bytes') return value / 1_000_000;
  return value;
}

/**
 * Rows of a chart: one per moment. A moment without data stays a gap and has
 * no text, so the tooltip does not show a figure nobody measured.
 */
export function metricRows(
  times: readonly string[],
  { unit, series }: Pick<MonitoringChart, 'unit' | 'series'>,
  text: {
    time: (iso: string) => string;
    value: (value: number) => string;
  },
): ChartRow[] {
  return times.map((time, index) => {
    const row: ChartRow = {
      id: time,
      label: text.time(time),
      values: {},
      texts: {},
    };
    for (const { id, values } of series) {
      const raw = values[index] ?? null;
      if (raw === null) {
        row.values[id] = null;
        continue;
      }
      const value = displayValue(unit, raw);
      row.values[id] = value;
      row.texts[id] = text.value(value);
    }
    return row;
  });
}

/** Whether anything was measured. A zero counts: "no errors" is an answer. */
export function hasMeasurements(
  chart: Pick<MonitoringChart, 'series'>,
): boolean {
  return chart.series.some(({ values }) =>
    values.some((value) => value !== null),
  );
}
