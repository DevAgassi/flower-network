/** One point, bar or slice group: what is drawn and what is written. */
export interface ChartRow {
  id: string;
  label: string;
  /** Coordinates by series key; null is a gap, never a zero. */
  values: Record<string, number | null>;
  /** The exact, formatted figures by series key, for the tooltip. */
  texts: Record<string, string>;
}

export interface ChartSeries {
  key: string;
  label: string;
  /** A theme colour, `var(--chart-1)` … `var(--chart-5)`. */
  color: string;
}

export const CHART_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
] as const;

/** Colour of the n-th series or slice; repeats after the last one. */
export function chartColor(index: number): string {
  return CHART_COLORS[index % CHART_COLORS.length] ?? CHART_COLORS[0];
}

/**
 * A label of at most `max` characters, cut in the middle: names of variants
 * differ at the end (`… · BQ-0004-L`, `… · BQ-0004-M`).
 */
export function shortenLabel(label: string, max = 34): string {
  if (label.length <= max) return label;
  const tail = Math.floor((max - 1) / 2);
  return `${label.slice(0, max - 1 - tail)}…${label.slice(-tail)}`;
}

/**
 * Whether a point has a value and no neighbour with one: no line passes
 * through it, so without a dot it would be invisible.
 */
export function isLonePoint(
  rows: readonly ChartRow[],
  key: string,
  index: number,
): boolean {
  const has = (at: number) => (rows[at]?.values[key] ?? null) !== null;
  return has(index) && !has(index - 1) && !has(index + 1);
}

/** Whether there is anything to draw: a value that is neither a gap nor 0. */
export function hasFigures(
  rows: readonly ChartRow[],
  series: readonly ChartSeries[],
): boolean {
  return rows.some((row) => series.some(({ key }) => !!row.values[key]));
}
