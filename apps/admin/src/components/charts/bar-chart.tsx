import {
  Bar,
  BarChart as RechartsBarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { type ChartRow, type ChartSeries, shortenLabel } from './chart';
import { ChartLegend, ChartTooltip } from './chart-tooltip';

/** Horizontal bars, one group per row: long names stay readable. */
export function BarChart({
  rows,
  series,
  formatAxis,
}: {
  rows: ChartRow[];
  series: readonly ChartSeries[];
  /** Short text of a value on the horizontal axis. */
  formatAxis: (value: number) => string;
}) {
  const labels = new Map(rows.map((row) => [row.id, row.label]));
  const height = 40 + rows.length * (16 + series.length * 14);
  return (
    <>
      <ResponsiveContainer width="100%" height={height}>
        <RechartsBarChart
          layout="vertical"
          data={rows}
          margin={{ top: 0, right: 16, bottom: 0, left: 0 }}
        >
          <CartesianGrid horizontal={false} stroke="var(--border)" />
          <XAxis
            type="number"
            tickFormatter={formatAxis}
            tickLine={false}
            axisLine={false}
            stroke="var(--muted-foreground)"
            fontSize={12}
          />
          <YAxis
            type="category"
            // Two rows may share a name, so the axis runs on ids.
            dataKey="id"
            tickFormatter={(id: string) => shortenLabel(labels.get(id) ?? id)}
            interval={0}
            width={170}
            tickLine={false}
            axisLine={false}
            stroke="var(--muted-foreground)"
            fontSize={12}
          />
          <ReferenceLine x={0} stroke="var(--border)" />
          <Tooltip
            cursor={{ fill: 'var(--muted)' }}
            content={<ChartTooltip series={series} />}
          />
          {series.map(({ key, label, color }) => (
            <Bar
              key={key}
              name={label}
              dataKey={(row: ChartRow) => row.values[key] ?? null}
              fill={color}
              maxBarSize={18}
              isAnimationActive={false}
            />
          ))}
        </RechartsBarChart>
      </ResponsiveContainer>
      {series.length > 1 && <ChartLegend series={series} />}
    </>
  );
}
