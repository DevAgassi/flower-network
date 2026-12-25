import { Link, createFileRoute, useRouter } from '@tanstack/react-router';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { z } from 'zod';
import { FirstRows } from '#/components/first-rows';
import { RouteNotFound } from '#/components/route-not-found';
import { Button } from '#/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import {
  marginPercent,
  PRESETS,
  isPreset,
  presetPeriod,
} from '#/analytics/period';
import { AnalyticsCharts } from '#/components/charts/analytics-charts';
import { accessibleLocations } from '#/locations/accessible';
import { requirePermission } from '#/lib/require-permission';
import {
  type AnalyticsDashboard,
  type AnalyticsFigures,
  getAnalyticsDashboard,
} from '#/server/analytics.functions';
import { listLocations } from '#/server/locations.functions';

const searchSchema = z.object({
  from: z.iso.date().optional().catch(undefined),
  to: z.iso.date().optional().catch(undefined),
  locationId: z.uuid().optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/analytics')({
  beforeLoad: ({ context }) => requirePermission(context, 'analytics:read'),
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => search,
  // Archived stores too: their figures stay in the history.
  loader: async ({ deps }) => {
    const [result, locations] = await Promise.all([
      getAnalyticsDashboard({ data: deps }),
      listLocations({ data: { includeArchived: true } }),
    ]);
    return { result, locations };
  },
  notFoundComponent: RouteNotFound,
  component: AnalyticsPage,
});

function AnalyticsPage() {
  const { result, locations } = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const router = useRouter();
  const t = useTranslations('analytics');
  const format = useFormatter();

  const stores = locations.filter(
    (location) =>
      location.kind === 'store' &&
      (me.locations === 'all' || me.locations.includes(location.id)),
  );
  const activeIds = new Set(
    accessibleLocations(locations, me.locations).map((l) => l.id),
  );
  const names = new Map(locations.map((l) => [l.id, l.name]));
  const dashboard = result.ok ? result.dashboard : null;

  const filters = (
    <div className="flex flex-wrap items-end gap-4">
      <div className="flex items-center gap-2">
        <Label htmlFor="analytics-store">{t('filters.store')}</Label>
        <Select
          value={search.locationId ?? 'all'}
          onValueChange={(value) =>
            void navigate({
              search: (prev) => ({
                ...prev,
                locationId: value === 'all' ? undefined : value,
              }),
            })
          }
        >
          <SelectTrigger id="analytics-store" className="w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('filters.allStores')}</SelectItem>
            {stores.map((candidate) => (
              <SelectItem key={candidate.id} value={candidate.id}>
                {candidate.name}
                {activeIds.has(candidate.id)
                  ? ''
                  : ` (${t('filters.archived')})`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center gap-2">
        <Label htmlFor="analytics-from">{t('filters.from')}</Label>
        <Input
          id="analytics-from"
          type="date"
          className="w-44"
          value={search.from ?? dashboard?.from ?? ''}
          onChange={(event) =>
            void navigate({
              search: (prev) => ({
                ...prev,
                from: event.target.value || undefined,
                to: prev.to ?? dashboard?.to,
              }),
            })
          }
        />
      </div>
      <div className="flex items-center gap-2">
        <Label htmlFor="analytics-to">{t('filters.to')}</Label>
        <Input
          id="analytics-to"
          type="date"
          className="w-44"
          value={search.to ?? dashboard?.to ?? ''}
          onChange={(event) =>
            void navigate({
              search: (prev) => ({
                ...prev,
                to: event.target.value || undefined,
                from: prev.from ?? dashboard?.from,
              }),
            })
          }
        />
      </div>
      {dashboard && (
        <div className="flex flex-wrap items-center gap-2">
          {PRESETS.map((preset) => {
            const period = presetPeriod(preset, dashboard.today);
            const active = isPreset(preset, dashboard, dashboard.today);
            return (
              <Button
                key={preset}
                asChild
                size="sm"
                variant={active ? 'default' : 'outline'}
              >
                <Link
                  to="/analytics"
                  search={(prev) => ({ ...prev, ...period })}
                >
                  {t(`presets.${preset}`)}
                </Link>
              </Button>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      {filters}
      {!result.ok ? (
        <p role="alert" className="text-destructive">
          {result.message}
        </p>
      ) : (
        <Dashboard
          dashboard={result.dashboard}
          names={names}
          onRefresh={() => void router.invalidate()}
          formatTime={(iso, timeZone) =>
            format.dateTime(new Date(iso), {
              dateStyle: 'medium',
              timeStyle: 'short',
              timeZone,
            })
          }
        />
      )}
    </div>
  );
}

function Dashboard({
  dashboard,
  names,
  onRefresh,
  formatTime,
}: {
  dashboard: AnalyticsDashboard;
  names: Map<string, string>;
  onRefresh: () => void;
  formatTime: (iso: string, timeZone: string) => string;
}) {
  const t = useTranslations('analytics');
  const reasons = useTranslations('analytics.wasteReasons');
  const formatMoney = useFormatMoney();
  const format = useFormatter();
  const money = (amount: string) => formatMoney(amount, dashboard.currency);
  const whole = (value: number) => format.number(value);
  const { totals } = dashboard;
  const percent = marginPercent(totals.margin, totals.netRevenue);

  const days = [...dashboard.days].reverse();
  const stores = dashboard.locations
    .map((row) => ({
      ...row,
      name: names.get(row.locationId) ?? row.locationId,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const none = '—';

  const figureHead = (
    <>
      <TableHead className="text-right">{t('columns.orders')}</TableHead>
      <TableHead className="text-right">{t('columns.goodsRevenue')}</TableHead>
      <TableHead className="text-right">{t('columns.returns')}</TableHead>
      <TableHead className="text-right">{t('columns.netRevenue')}</TableHead>
      <TableHead className="text-right">{t('columns.costOfSales')}</TableHead>
      <TableHead className="text-right">{t('columns.margin')}</TableHead>
      <TableHead className="text-right">{t('columns.wasteCost')}</TableHead>
    </>
  );
  const figureCells = (row: AnalyticsFigures) => (
    <>
      <TableCell className="text-right">{whole(row.ordersCount)}</TableCell>
      <TableCell className="text-right">{money(row.goodsRevenue)}</TableCell>
      <TableCell className="text-right">{money(row.returnedValue)}</TableCell>
      <TableCell className="text-right">{money(row.netRevenue)}</TableCell>
      <TableCell className="text-right">{money(row.costOfSales)}</TableCell>
      <TableCell className="text-right">{money(row.margin)}</TableCell>
      <TableCell className="text-right">{money(row.wasteCost)}</TableCell>
    </>
  );
  const variantLabel = (row: {
    variantId: string | null;
    productName: string | null;
    sku: string | null;
  }) =>
    row.variantId === null ? (
      t('customBouquets')
    ) : (
      <>
        {row.productName ?? none}
        {row.sku && <span className="text-muted-foreground"> · {row.sku}</span>}
      </>
    );

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi title={t('kpi.netRevenue')} value={money(totals.netRevenue)} />
        <Kpi
          title={t('kpi.margin')}
          value={money(totals.margin)}
          note={
            percent === null
              ? t('kpi.marginPercentNone')
              : t('kpi.marginPercent', {
                  percent: format.number(percent, {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  }),
                })
          }
        />
        <Kpi title={t('kpi.costOfSales')} value={money(totals.costOfSales)} />
        <Kpi title={t('kpi.orders')} value={whole(totals.ordersCount)} />
        <Kpi
          title={t('kpi.wasteCost')}
          value={money(totals.wasteCost)}
          note={t('kpi.wastePieces', { count: totals.wasteQty })}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <p className="text-muted-foreground">
          {dashboard.refreshedAt === null
            ? t('freshness.never')
            : t('freshness.asOf', {
                time: formatTime(dashboard.refreshedAt, dashboard.timeZone),
              })}
        </p>
        <Button variant="outline" size="sm" onClick={onRefresh}>
          {t('refresh')}
        </Button>
      </div>

      <AnalyticsCharts dashboard={dashboard} names={names} />

      <Section title={t('sections.days')}>
        <FirstRows key={`${dashboard.from} ${dashboard.to}`} rows={days}>
          {(visible) => (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('columns.day')}</TableHead>
                  {figureHead}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((row) => (
                  <TableRow key={row.businessDate}>
                    <TableCell className="font-medium">
                      {/* A business date has no time: format it as a UTC date. */}
                      {format.dateTime(
                        new Date(`${row.businessDate}T00:00:00Z`),
                        {
                          dateStyle: 'medium',
                          timeZone: 'UTC',
                        },
                      )}
                    </TableCell>
                    {figureCells(row)}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </FirstRows>
      </Section>

      <Section title={t('sections.stores')}>
        {stores.length === 0 ? (
          <p className="text-muted-foreground">{t('empty')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.store')}</TableHead>
                {figureHead}
              </TableRow>
            </TableHeader>
            <TableBody>
              {stores.map((row) => (
                <TableRow key={row.locationId}>
                  <TableCell className="font-medium">{row.name}</TableCell>
                  {figureCells(row)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section title={t('sections.channels')}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.channel')}</TableHead>
              <TableHead className="text-right">
                {t('columns.orders')}
              </TableHead>
              <TableHead className="text-right">{t('columns.items')}</TableHead>
              <TableHead className="text-right">
                {t('columns.goodsRevenue')}
              </TableHead>
              <TableHead className="text-right">
                {t('columns.shipping')}
              </TableHead>
              <TableHead className="text-right">{t('columns.cost')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {dashboard.channels.map((row) => (
              <TableRow key={row.channel}>
                <TableCell className="font-medium">
                  {t(`channels.${row.channel}`)}
                </TableCell>
                <TableCell className="text-right">
                  {whole(row.ordersCount)}
                </TableCell>
                <TableCell className="text-right">
                  {whole(row.itemsQty)}
                </TableCell>
                <TableCell className="text-right">
                  {money(row.goodsRevenue)}
                </TableCell>
                <TableCell className="text-right">
                  {money(row.shippingRevenue)}
                </TableCell>
                <TableCell className="text-right">{money(row.cost)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>

      <Section title={t('sections.wasteReasons')}>
        {dashboard.wasteReasons.length === 0 ? (
          <p className="text-muted-foreground">{t('empty')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.reason')}</TableHead>
                <TableHead className="text-right">
                  {t('columns.pieces')}
                </TableHead>
                <TableHead className="text-right">
                  {t('columns.cost')}
                </TableHead>
                <TableHead className="text-right">
                  {t('columns.averageAge')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dashboard.wasteReasons.map((row) => (
                <TableRow key={row.reason}>
                  <TableCell className="font-medium">
                    {reasons(row.reason)}
                  </TableCell>
                  <TableCell className="text-right">{whole(row.qty)}</TableCell>
                  <TableCell className="text-right">
                    {money(row.cost)}
                  </TableCell>
                  <TableCell className="text-right">
                    {format.number(row.averageAgeHours, {
                      maximumFractionDigits: 1,
                    })}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section title={t('sections.topVariants')}>
        <p className="text-muted-foreground text-sm">{t('topVariantsNote')}</p>
        {dashboard.topVariants.length === 0 ? (
          <p className="text-muted-foreground">{t('empty')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.variant')}</TableHead>
                <TableHead className="text-right">
                  {t('columns.pieces')}
                </TableHead>
                <TableHead className="text-right">
                  {t('columns.lineTotal')}
                </TableHead>
                <TableHead className="text-right">
                  {t('columns.cost')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dashboard.topVariants.map((row) => (
                <TableRow key={row.variantId ?? 'custom'}>
                  <TableCell className="font-medium">
                    {variantLabel(row)}
                  </TableCell>
                  <TableCell className="text-right">{whole(row.qty)}</TableCell>
                  <TableCell className="text-right">
                    {money(row.lineTotal)}
                  </TableCell>
                  <TableCell className="text-right">
                    {money(row.cost)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section title={t('sections.topWaste')}>
        {dashboard.topWasteVariants.length === 0 ? (
          <p className="text-muted-foreground">{t('empty')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.variant')}</TableHead>
                <TableHead className="text-right">
                  {t('columns.pieces')}
                </TableHead>
                <TableHead className="text-right">
                  {t('columns.cost')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dashboard.topWasteVariants.map((row) => (
                <TableRow key={row.variantId ?? 'custom'}>
                  <TableCell className="font-medium">
                    {variantLabel(row)}
                  </TableCell>
                  <TableCell className="text-right">{whole(row.qty)}</TableCell>
                  <TableCell className="text-right">
                    {money(row.cost)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
    </>
  );
}

function Kpi({
  title,
  value,
  note,
}: {
  title: string;
  value: string;
  note?: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-muted-foreground text-sm font-medium">
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-2xl font-semibold">{value}</p>
        {note && <p className="text-muted-foreground text-sm">{note}</p>}
      </CardContent>
    </Card>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}
