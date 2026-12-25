import { Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { type ChartRow, type ChartSeries, chartColor } from './chart';
import { ChartTooltip } from './chart-tooltip';

/** Shares of a whole; the legend carries every exact figure and its share. */
export function DonutChart({
  rows,
  series,
  formatShare,
}: {
  rows: ChartRow[];
  /** The one series the shares are taken of. */
  series: ChartSeries;
  /** Text of a share, 0 to 1. */
  formatShare: (share: number) => string;
}) {
  const value = (row: ChartRow) => Math.max(0, row.values[series.key] ?? 0);
  const total = rows.reduce((sum, row) => sum + value(row), 0);
  const slices = rows.map((row, index) => ({
    ...row,
    share: value(row),
    fill: chartColor(index),
  }));
  return (
    <div className="flex flex-wrap items-center gap-6">
      <div className="h-48 w-48 shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={slices}
              dataKey="share"
              nameKey="label"
              innerRadius="60%"
              outerRadius="100%"
              stroke="var(--card)"
              isAnimationActive={false}
            />
            <Tooltip content={<ChartTooltip series={[series]} />} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="flex flex-col gap-2 text-sm">
        {slices.map((slice) => (
          <li key={slice.id} className="flex items-center gap-2">
            <span
              aria-hidden
              className="size-2 rounded-full"
              style={{ background: slice.fill }}
            />
            <span>{slice.label}</span>
            <span className="tabular-nums">{slice.texts[series.key]}</span>
            <span className="text-muted-foreground tabular-nums">
              {formatShare(total === 0 ? 0 : slice.share / total)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
