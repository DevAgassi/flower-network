import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useFormatter, useTranslations } from 'use-intl';
import { chartColor } from '#/components/charts/chart';
import { ChartCard } from '#/components/charts/chart-card';
import { LineChart } from '#/components/charts/line-chart';
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert';
import { Badge } from '#/components/ui/badge';
import { Button } from '#/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import {
  elapsed,
  hasMeasurements,
  METRICS_RANGES,
  type MetricsRange,
  type MetricUnit,
  metricRows,
  needsDate,
} from '#/monitoring/metrics';
import {
  getMonitoringMetrics,
  type MonitoringMetrics,
} from '#/server/monitoring.functions';
import { MONITORING_KEY, Section, Unavailable } from './section';

/** What Prometheus knows: charts of the period, scrape targets, alerts. */
export function Metrics({ range }: { range: MetricsRange }) {
  const t = useTranslations('monitoring');
  const load = useServerFn(getMonitoringMetrics);
  const { data, isError, isPlaceholderData, dataUpdatedAt } = useQuery({
    queryKey: [MONITORING_KEY, 'metrics', range],
    // The answer keeps its period: during a change the old one stays shown.
    queryFn: async () => ({
      range,
      metrics: await load({ data: { range } }),
    }),
    staleTime: 0,
    refetchInterval: 30_000,
    placeholderData: keepPreviousData,
  });

  const ranges = (
    <div className="flex flex-wrap gap-2">
      {METRICS_RANGES.map((candidate) => (
        <Button
          key={candidate}
          asChild
          size="sm"
          variant={candidate === range ? 'default' : 'outline'}
        >
          <Link to="/monitoring" search={{ range: candidate }} replace>
            {t(`ranges.${candidate}`)}
          </Link>
        </Button>
      ))}
    </div>
  );

  if (isError || !data || data.metrics.status !== 'ok') {
    return (
      <Section title={t('metrics.title')} actions={ranges}>
        {isError ? (
          <Unavailable>{t('apiUnavailable')}</Unavailable>
        ) : !data ? (
          <p className="text-muted-foreground">{t('loading')}</p>
        ) : data.metrics.status === 'not_configured' ? (
          <p className="text-muted-foreground">{t('metrics.notConfigured')}</p>
        ) : (
          <Unavailable>{t('metrics.unavailable')}</Unavailable>
        )}
      </Section>
    );
  }
  return (
    <>
      <Alerts alerts={data.metrics.alerts} now={dataUpdatedAt} />
      <Section title={t('metrics.title')} actions={ranges}>
        <div
          aria-busy={isPlaceholderData}
          className={isPlaceholderData ? 'opacity-60' : undefined}
        >
          <Charts metrics={data.metrics} range={data.range} />
        </div>
      </Section>
      <Targets targets={data.metrics.targets} now={dataUpdatedAt} />
    </>
  );
}

function Charts({
  metrics,
  range,
}: {
  metrics: MonitoringMetrics;
  range: MetricsRange;
}) {
  const t = useTranslations('monitoring');
  const format = useFormatter();

  const time = (iso: string) =>
    format.dateTime(new Date(iso), {
      ...(needsDate(range) ? { day: 'numeric', month: 'short' } : {}),
      hour: '2-digit',
      minute: '2-digit',
    });
  /** A value of `displayValue`: milliseconds and megabytes already. */
  const value = (unit: MetricUnit) => (figure: number) => {
    switch (unit) {
      case 'per_second':
        return t('units.perSecond', {
          value: format.number(figure, { maximumSignificantDigits: 3 }),
        });
      case 'ratio':
        return format.number(figure, {
          style: 'percent',
          maximumFractionDigits: 2,
        });
      case 'seconds':
        return format.number(figure, {
          style: 'unit',
          unit: 'millisecond',
          maximumSignificantDigits: 3,
        });
      case 'bytes':
        return format.number(figure, {
          style: 'unit',
          unit: 'megabyte',
          maximumFractionDigits: 0,
        });
      case 'count':
        return format.number(figure, { maximumFractionDigits: 1 });
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {metrics.charts.map((chart) => (
        <ChartCard
          key={chart.id}
          title={t(`charts.${chart.id}`)}
          empty={!hasMeasurements(chart) && t('metrics.empty')}
        >
          <LineChart
            rows={metricRows(metrics.times, chart, {
              time,
              value: value(chart.unit),
            })}
            series={chart.series.map(({ id }, index) => ({
              key: id,
              label: t(
                chart.id === 'errors' ? 'series.failed' : `series.${id}`,
              ),
              color: chartColor(index + 1),
            }))}
            formatAxis={value(chart.unit)}
            height={220}
            // Without errors the axis would run to 400%.
            axisTop={chart.unit === 'ratio' ? 0.01 : undefined}
          />
        </ChartCard>
      ))}
    </div>
  );
}

function Targets({
  targets,
  now,
}: {
  targets: MonitoringMetrics['targets'];
  now: number;
}) {
  const t = useTranslations('monitoring');
  const format = useFormatter();
  return (
    <Section title={t('targets.title')}>
      <p className="text-muted-foreground text-sm">
        {t('targets.description')}
      </p>
      {targets.length === 0 ? (
        <p className="text-muted-foreground">{t('targets.empty')}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('targets.columns.job')}</TableHead>
              <TableHead>{t('targets.columns.status')}</TableHead>
              <TableHead>{t('targets.columns.since')}</TableHead>
              <TableHead>{t('targets.columns.lastScrape')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {targets.map((target, index) => {
              const { job, status, lastScrapeAt, since, sinceExact } = target;
              return (
                // A job may have several targets; the list has no other key.
                <TableRow key={`${job}-${index}`}>
                  <TableCell className="font-medium">{job}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        status === 'up'
                          ? 'secondary'
                          : status === 'down'
                            ? 'destructive'
                            : 'outline'
                      }
                    >
                      {t(`targets.status.${status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Since at={since} now={now} exact={sinceExact} />
                  </TableCell>
                  <TableCell>
                    {lastScrapeAt === null
                      ? '—'
                      : format.dateTime(new Date(lastScrapeAt), {
                          timeStyle: 'medium',
                        })}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}

/** When a state began and how long it has lasted. */
function Since({
  at,
  now,
  exact = true,
}: {
  at: string | null;
  now: number;
  exact?: boolean;
}) {
  const t = useTranslations('monitoring');
  const format = useFormatter();
  if (at === null) return '—';
  const { days, hours, minutes } = elapsed(at, now);
  const time = format.dateTime(new Date(at), {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  const duration =
    days > 0
      ? t('since.days', { days, hours })
      : hours > 0
        ? t('since.hours', { hours, minutes })
        : t('since.minutes', { minutes });
  return (
    <>
      <span className="font-medium">
        {exact ? duration : t('since.atLeast', { duration })}
      </span>{' '}
      <span className="text-muted-foreground">{t('since.from', { time })}</span>
    </>
  );
}

function Alerts({
  alerts,
  now,
}: {
  alerts: MonitoringMetrics['alerts'];
  now: number;
}) {
  const t = useTranslations('monitoring');
  return (
    <Section title={t('alerts.title')}>
      {alerts.length === 0 ? (
        <Alert variant="destructive">
          <AlertTitle>{t('alerts.noneTitle')}</AlertTitle>
          <AlertDescription>{t('alerts.noneDescription')}</AlertDescription>
        </Alert>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('alerts.columns.name')}</TableHead>
              <TableHead>{t('alerts.columns.state')}</TableHead>
              <TableHead>{t('alerts.columns.since')}</TableHead>
              <TableHead>{t('alerts.columns.summary')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {alerts.map(({ name, state, summary, activeAt }, index) => (
              // Several rules may share a name.
              <TableRow key={`${name}-${index}`}>
                <TableCell className="font-medium">{name}</TableCell>
                <TableCell>
                  <Badge
                    variant={
                      state === 'firing'
                        ? 'destructive'
                        : state === 'pending'
                          ? 'outline'
                          : 'secondary'
                    }
                  >
                    {t(`alerts.state.${state}`)}
                  </Badge>
                </TableCell>
                <TableCell>
                  <Since at={activeAt} now={now} />
                </TableCell>
                <TableCell className="whitespace-normal">
                  {summary ?? '—'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}
