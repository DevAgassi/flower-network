import { currencyFractionDigits } from '@flower/i18n';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { moneyRow } from '#/analytics/charts';
import type { AnalyticsDashboard } from '#/server/analytics.functions';
import { BarChart } from './bar-chart';
import {
  type ChartRow,
  type ChartSeries,
  chartColor,
  hasFigures,
} from './chart';
import { ChartCard } from './chart-card';
import { DonutChart } from './donut-chart';
import { LineChart } from './line-chart';

/** Stores on the chart: every bar adds height. The table has all of them. */
const MAX_STORES = 8;

/** The figures of the dashboard's tables, drawn. */
export function AnalyticsCharts({
  dashboard,
  names,
}: {
  dashboard: AnalyticsDashboard;
  /** Store names by location id. */
  names: ReadonlyMap<string, string>;
}) {
  const t = useTranslations('analytics');
  const formatMoney = useFormatMoney();
  const format = useFormatter();
  const { currency } = dashboard;
  const money = {
    fractionDigits: currencyFractionDigits(currency),
    format: (amount: string) => formatMoney(amount, currency),
  };
  const axis = (value: number) =>
    format.number(value, { notation: 'compact', maximumFractionDigits: 1 });

  const netRevenue: ChartSeries = {
    key: 'netRevenue',
    label: t('columns.netRevenue'),
    color: chartColor(1),
  };
  const margin: ChartSeries = {
    key: 'margin',
    label: t('columns.margin'),
    color: chartColor(2),
  };
  const wasteCost: ChartSeries = {
    key: 'wasteCost',
    label: t('columns.wasteCost'),
    color: chartColor(0),
  };
  const goodsRevenue: ChartSeries = {
    key: 'goodsRevenue',
    label: t('columns.goodsRevenue'),
    color: chartColor(1),
  };
  const lineTotal: ChartSeries = {
    key: 'lineTotal',
    label: t('columns.lineTotal'),
    color: chartColor(1),
  };

  const days = dashboard.days.map((row) =>
    moneyRow(
      row.businessDate,
      // A business date has no time: format it as a UTC date.
      format.dateTime(new Date(`${row.businessDate}T00:00:00Z`), {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      }),
      {
        netRevenue: row.netRevenue,
        margin: row.margin,
        wasteCost: row.wasteCost,
      },
      money,
    ),
  );
  const stores = dashboard.locations
    .map((row) =>
      moneyRow(
        row.locationId,
        names.get(row.locationId) ?? row.locationId,
        { netRevenue: row.netRevenue, margin: row.margin },
        money,
      ),
    )
    .sort((a, b) => (b.values.netRevenue ?? 0) - (a.values.netRevenue ?? 0));
  const channels = dashboard.channels.map((row) =>
    moneyRow(
      row.channel,
      t(`channels.${row.channel}`),
      { goodsRevenue: row.goodsRevenue },
      money,
    ),
  );
  const reasons = dashboard.wasteReasons
    .map((row) =>
      moneyRow(
        row.reason,
        t(`wasteReasons.${row.reason}`),
        { wasteCost: row.cost },
        money,
      ),
    )
    .sort((a, b) => (b.values.wasteCost ?? 0) - (a.values.wasteCost ?? 0));
  const variantLabel = (row: {
    variantId: string | null;
    productName: string | null;
    sku: string | null;
  }) =>
    row.variantId === null
      ? t('customBouquets')
      : [row.productName, row.sku].filter(Boolean).join(' · ') || '—';
  const top = dashboard.topVariants.map((row) =>
    moneyRow(
      row.variantId ?? 'custom',
      variantLabel(row),
      { lineTotal: row.lineTotal },
      money,
    ),
  );
  const topWaste = dashboard.topWasteVariants.map((row) =>
    moneyRow(
      row.variantId ?? 'custom',
      variantLabel(row),
      { wasteCost: row.cost },
      money,
    ),
  );

  const empty = (rows: ChartRow[], series: ChartSeries[]) =>
    !hasFigures(rows, series) && t('empty');
  const trend = [netRevenue, margin, wasteCost];

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <ChartCard
        title={t('sections.days')}
        empty={empty(days, trend)}
        className="lg:col-span-2"
      >
        <LineChart rows={days} series={trend} formatAxis={axis} />
      </ChartCard>
      <ChartCard
        title={t('sections.stores')}
        empty={empty(stores, [netRevenue, margin])}
      >
        <BarChart
          rows={stores.slice(0, MAX_STORES)}
          series={[netRevenue, margin]}
          formatAxis={axis}
        />
        {stores.length > MAX_STORES && (
          <p className="text-muted-foreground mt-2 text-sm">
            {t('topStoresNote', { shown: MAX_STORES, total: stores.length })}
          </p>
        )}
      </ChartCard>
      <ChartCard
        title={t('sections.channels')}
        empty={empty(channels, [goodsRevenue])}
      >
        <DonutChart
          rows={channels}
          series={goodsRevenue}
          formatShare={(share) =>
            format.number(share, {
              style: 'percent',
              maximumFractionDigits: 1,
            })
          }
        />
      </ChartCard>
      <ChartCard
        title={t('sections.topVariants')}
        empty={empty(top, [lineTotal])}
      >
        <BarChart rows={top} series={[lineTotal]} formatAxis={axis} />
      </ChartCard>
      <ChartCard
        title={t('sections.topWaste')}
        empty={empty(topWaste, [wasteCost])}
      >
        <BarChart rows={topWaste} series={[wasteCost]} formatAxis={axis} />
      </ChartCard>
      <ChartCard
        title={t('sections.wasteReasons')}
        empty={empty(reasons, [wasteCost])}
        className="lg:col-span-2"
      >
        <BarChart rows={reasons} series={[wasteCost]} formatAxis={axis} />
      </ChartCard>
    </div>
  );
}
