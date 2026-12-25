import {
  CartesianGrid,
  Line,
  LineChart as RechartsLineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { type ChartRow, type ChartSeries, isLonePoint } from './chart';
import { ChartLegend, ChartTooltip } from './chart-tooltip';

/** What Recharts passes to a dot. */
interface DotProps {
  cx?: number;
  cy?: number;
  index: number;
}

/** Lines over time; a null value breaks the line. */
export function LineChart({
  rows,
  series,
  formatAxis,
  height = 260,
  axisTop,
}: {
  rows: ChartRow[];
  series: readonly ChartSeries[];
  /** Short text of a value on the vertical axis. */
  formatAxis: (value: number) => string;
  height?: number;
  /** The axis starts at 0 and reaches at least this value. */
  axisTop?: number;
}) {
  const labels = new Map(rows.map((row) => [row.id, row.label]));
  return (
    <>
      <ResponsiveContainer width="100%" height={height}>
        <RechartsLineChart
          data={rows}
          margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
        >
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="id"
            tickFormatter={(id: string) => labels.get(id) ?? id}
            minTickGap={32}
            tickLine={false}
            stroke="var(--muted-foreground)"
            fontSize={12}
          />
          <YAxis
            tickFormatter={formatAxis}
            domain={
              axisTop === undefined
                ? undefined
                : [0, (max: number) => Math.max(max, axisTop)]
            }
            width={72}
            tickLine={false}
            axisLine={false}
            stroke="var(--muted-foreground)"
            fontSize={12}
          />
          <ReferenceLine y={0} stroke="var(--border)" />
          <Tooltip content={<ChartTooltip series={series} />} />
          {series.map(({ key, label, color }) => (
            <Line
              key={key}
              name={label}
              dataKey={(row: ChartRow) => row.values[key] ?? null}
              stroke={color}
              strokeWidth={2}
              dot={({ cx, cy, index }: DotProps) =>
                isLonePoint(rows, key, index) ? (
                  <circle key={index} cx={cx} cy={cy} r={3} fill={color} />
                ) : (
                  <g key={index} />
                )
              }
              connectNulls={false}
              isAnimationActive={false}
            />
          ))}
        </RechartsLineChart>
      </ResponsiveContainer>
      <ChartLegend series={series} />
    </>
  );
}
