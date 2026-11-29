import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { z } from 'zod';
import { DocumentStatusBadge } from '#/components/documents/document-status-badge';
import { Button } from '#/components/ui/button';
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
import { useCurrency } from '#/documents/currency';
import { accessibleLocations } from '#/locations/accessible';
import { listLocations } from '#/server/locations.functions';
import { listStockTransfers } from '#/server/stock-transfers.functions';

const STATUSES = [
  'draft',
  'shipped',
  'received',
  'closed',
  'cancelled',
] as const;

const searchSchema = z.object({
  status: z.enum(STATUSES).optional().catch(undefined),
  locationId: z.uuid().optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/stock-transfers/')({
  validateSearch: searchSchema,
  // Archived locations too: old transfers still name them.
  loader: () => listLocations({ data: { includeArchived: true } }),
  component: StockTransferList,
});

/** Select values cannot be empty: this stands for "no filter". */
const ANY = '__any__';

function StockTransferList() {
  const locations = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('stockTransfers');
  const common = useTranslations('common');
  const statuses = useTranslations('documents.statuses');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const list = useServerFn(listStockTransfers);
  const showCosts = me.permissions.includes('inventory:costs');

  const transfers = useInfiniteQuery({
    queryKey: ['stock-transfers', search],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({ data: { ...search, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = transfers.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = Boolean(search.status || search.locationId);
  const accessible = accessibleLocations(locations, me.locations);
  // A filter on an archived location (from the URL) keeps its name in the select.
  const selected = locations.find((l) => l.id === search.locationId);
  const locationOptions =
    selected && !accessible.some((l) => l.id === selected.id)
      ? [...accessible, selected]
      : accessible;
  const locationName = (id: string) =>
    locations.find((location) => location.id === id)?.name ?? id.slice(0, 8);
  const dateTime = (iso: string | null) =>
    iso
      ? format.dateTime(new Date(iso), {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : '—';

  function setSearch(next: Partial<typeof search>) {
    void navigate({ search: (current) => ({ ...current, ...next }) });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        {me.permissions.includes('inventory:transfer') && (
          <Button asChild>
            <Link to="/stock-transfers/new">{t('add')}</Link>
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={search.status ?? ANY}
          onValueChange={(value) =>
            setSearch({
              status:
                value === ANY
                  ? undefined
                  : (value as (typeof STATUSES)[number]),
            })
          }
        >
          <SelectTrigger aria-label={t('filters.status')} className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('filters.anyStatus')}</SelectItem>
            {STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {statuses(status)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={search.locationId ?? ANY}
          onValueChange={(value) =>
            setSearch({ locationId: value === ANY ? undefined : value })
          }
        >
          <SelectTrigger aria-label={t('filters.location')} className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('filters.anyLocation')}</SelectItem>
            {locationOptions.map((location) => (
              <SelectItem key={location.id} value={location.id}>
                {location.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {filtered && (
          <Button
            variant="ghost"
            onClick={() => {
              void navigate({ search: {} });
            }}
          >
            {t('filters.clear')}
          </Button>
        )}
      </div>
      {transfers.isPending ? null : transfers.isError ? (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void transfers.refetch()}>
            {common('retry')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground">
          {filtered ? t('emptyFiltered') : t('empty')}
        </p>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.number')}</TableHead>
                <TableHead>{t('columns.status')}</TableHead>
                <TableHead>{t('columns.route')}</TableHead>
                <TableHead>{t('columns.lines')}</TableHead>
                <TableHead>{t('columns.shippedAt')}</TableHead>
                <TableHead>{t('columns.receivedAt')}</TableHead>
                {showCosts && (
                  <TableHead className="text-right">
                    {t('columns.lossCost')}
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((transfer) => (
                <TableRow key={transfer.id}>
                  <TableCell className="font-medium">
                    <Link
                      to="/stock-transfers/$id"
                      params={{ id: transfer.id }}
                      className="underline-offset-4 hover:underline"
                    >
                      {transfer.number}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <DocumentStatusBadge status={transfer.status} />
                  </TableCell>
                  <TableCell>
                    {locationName(transfer.fromLocationId)} {'→'}{' '}
                    {locationName(transfer.toLocationId)}
                  </TableCell>
                  <TableCell>{transfer.itemCount}</TableCell>
                  <TableCell>{dateTime(transfer.shippedAt)}</TableCell>
                  <TableCell>{dateTime(transfer.receivedAt)}</TableCell>
                  {showCosts && (
                    <TableCell className="text-right">
                      {transfer.lossCost === null
                        ? '—'
                        : formatMoney(transfer.lossCost, currency)}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {transfers.hasNextPage && (
            <div>
              <Button
                variant="outline"
                disabled={transfers.isFetchingNextPage}
                onClick={() => void transfers.fetchNextPage()}
              >
                {common('showMore')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
