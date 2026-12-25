import type { ChartRow, ChartSeries } from './chart';

/**
 * Tooltip with the exact texts of the row, not the drawn coordinates. Recharts
 * passes `active` and `payload` to the element given as `content`.
 */
export function ChartTooltip({
  active,
  payload,
  series,
}: {
  active?: boolean;
  payload?: readonly { payload?: unknown }[];
  series: readonly ChartSeries[];
}) {
  const row = payload?.[0]?.payload as ChartRow | undefined;
  if (!active || !row) return null;
  return (
    <div className="bg-popover text-popover-foreground rounded-md border px-3 py-2 text-sm shadow-md">
      <p className="font-medium">{row.label}</p>
      {series.map(({ key, label, color }) =>
        row.texts[key] === undefined ? null : (
          <p key={key} className="flex items-center gap-2">
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full"
              style={{ background: color }}
            />
            <span className="text-muted-foreground">{label}</span>
            <span className="ml-auto tabular-nums">{row.texts[key]}</span>
          </p>
        ),
      )}
    </div>
  );
}

/** Names of the series under a chart, in text colour so they stay readable. */
export function ChartLegend({ series }: { series: readonly ChartSeries[] }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {series.map(({ key, label, color }) => (
        <li key={key} className="flex items-center gap-2">
          <span
            aria-hidden
            className="size-2 rounded-full"
            style={{ background: color }}
          />
          {label}
        </li>
      ))}
    </ul>
  );
}
