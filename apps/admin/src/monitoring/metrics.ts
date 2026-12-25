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
