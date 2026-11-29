import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useFormatMoney } from '@flower/i18n/react';
import { X } from 'lucide-react';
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
import { listGoodsReceipts } from '#/server/goods-receipts.functions';
import { listLocations } from '#/server/locations.functions';

const STATUSES = ['draft', 'posted', 'cancelled'] as const;

const searchSchema = z.object({
  status: z.enum(STATUSES).optional().catch(undefined),
  locationId: z.uuid().optional().catch(undefined),
  supplierId: z.uuid().optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/goods-receipts/')({
  validateSearch: searchSchema,
  // Archived locations too: old receipts still name them.
  loader: () => listLocations({ data: { includeArchived: true } }),
  component: GoodsReceiptList,
});

/** Select values cannot be empty: this stands for "no filter". */
const ANY = '__any__';

function GoodsReceiptList() {
  const locations = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('goodsReceipts');
  const common = useTranslations('common');
  const statuses = useTranslations('documents.statuses');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const list = useServerFn(listGoodsReceipts);

  const receipts = useInfiniteQuery({
    queryKey: ['goods-receipts', search],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({ data: { ...search, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = receipts.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = Boolean(
    search.status || search.locationId || search.supplierId,
  );
  const accessible = accessibleLocations(locations, me.locations);
  // A filter on an archived location (from the URL) keeps its name in the select.
  const selected = locations.find((l) => l.id === search.locationId);
  const locationOptions =
    selected && !accessible.some((l) => l.id === selected.id)
      ? [...accessible, selected]
      : accessible;
  const locationName = (id: string) =>
    locations.find((location) => location.id === id)?.name ?? id.slice(0, 8);
  // The supplier is only known from the receipts themselves (the chip has no supplier list behind it).
  const supplierName = items[0]?.supplier.name;

  function setSearch(next: Partial<typeof search>) {
    void navigate({ search: (current) => ({ ...current, ...next }) });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        {me.permissions.includes('procurement:manage') && (
          <Button asChild>
            <Link to="/goods-receipts/new">{t('add')}</Link>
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
        {search.supplierId && (
          <Button
            variant="secondary"
            size="sm"
            aria-label={t('filters.removeSupplier')}
            onClick={() => setSearch({ supplierId: undefined })}
          >
            {supplierName
              ? t('filters.supplier', { name: supplierName })
              : t('filters.supplierGeneric')}
            <X />
          </Button>
        )}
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
      {receipts.isPending ? null : receipts.isError ? (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void receipts.refetch()}>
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
                <TableHead>{t('columns.date')}</TableHead>
                <TableHead>{t('columns.supplier')}</TableHead>
                <TableHead>{t('columns.location')}</TableHead>
                <TableHead>{t('columns.lines')}</TableHead>
                <TableHead className="text-right">
                  {t('columns.total')}
                </TableHead>
                <TableHead>{t('columns.status')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((receipt) => (
                <TableRow key={receipt.id}>
                  <TableCell className="font-medium">
                    <Link
                      to="/goods-receipts/$id"
                      params={{ id: receipt.id }}
                      className="underline-offset-4 hover:underline"
                    >
                      {receipt.number}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {format.dateTime(
                      new Date(receipt.receivedAt ?? receipt.createdAt),
                      { dateStyle: 'medium', timeStyle: 'short' },
                    )}
                  </TableCell>
                  <TableCell>{receipt.supplier.name}</TableCell>
                  <TableCell>{locationName(receipt.locationId)}</TableCell>
                  <TableCell>{receipt.itemCount}</TableCell>
                  <TableCell className="text-right">
                    {formatMoney(receipt.totalCost, currency)}
                  </TableCell>
                  <TableCell>
                    <DocumentStatusBadge status={receipt.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {receipts.hasNextPage && (
            <div>
              <Button
                variant="outline"
                disabled={receipts.isFetchingNextPage}
                onClick={() => void receipts.fetchNextPage()}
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
