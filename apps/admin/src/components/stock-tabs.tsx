import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { Button } from '#/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { useCurrency } from '#/documents/currency';
import type { Permission } from '#/navigation';
import {
  formatSignedQty,
  sourceHref,
  type StockSourceType,
} from '#/stock/labels';
import {
  type StockAnswer,
  listBatches,
  listMovements,
  listStock,
} from '#/server/stock.functions';

interface StockListProps<T> {
  queryKey: readonly unknown[];
  fetchPage: (cursor: string | undefined) => Promise<StockAnswer<T>>;
  emptyText: string;
  head: ReactNode;
  row: (item: T) => ReactNode;
  rowKey: (item: T) => string;
}

/** A cursor list of one stock tab: loading, failure (403 included), empty, table and "Show more". */
function StockList<T>({
  queryKey,
  fetchPage,
  emptyText,
  head,
  row,
  rowKey,
}: StockListProps<T>) {
  const t = useTranslations('stock');
  const common = useTranslations('common');
  const errors = useTranslations('errors');

  const pages = useInfiniteQuery({
    queryKey,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    getNextPageParam: (answer) =>
      answer.ok ? (answer.page.nextCursor ?? undefined) : undefined,
  });

  if (pages.isPending) return null;
  const failed = pages.data?.pages.find((answer) => !answer.ok);
  if (pages.isError || !pages.data) {
    return (
      <div className="flex items-center gap-2">
        <p className="text-destructive">{t('loadFailed')}</p>
        <Button variant="outline" onClick={() => void pages.refetch()}>
          {common('retry')}
        </Button>
      </div>
    );
  }
  if (failed && !failed.ok) {
    return <p className="text-destructive">{errors(failed.error)}</p>;
  }
  const items = pages.data.pages.flatMap((answer) =>
    answer.ok ? answer.page.items : [],
  );
  if (items.length === 0) {
    return <p className="text-muted-foreground">{emptyText}</p>;
  }
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>{head}</TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => (
            <TableRow key={rowKey(item)}>{row(item)}</TableRow>
          ))}
        </TableBody>
      </Table>
      {pages.hasNextPage && (
        <div>
          <Button
            variant="outline"
            disabled={pages.isFetchingNextPage}
            onClick={() => void pages.fetchNextPage()}
          >
            {common('showMore')}
          </Button>
        </div>
      )}
    </>
  );
}

function useDateTime() {
  const format = useFormatter();
  return (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });
}

interface TabProps {
  locationId: string;
}

interface BalancesTabProps extends TabProps {
  /** Opens batches or movements of one variant. */
  onOpenVariant: (
    tab: 'batches' | 'movements',
    variant: { variantId: string; sku: string },
  ) => void;
}

export function BalancesTab({ locationId, onOpenVariant }: BalancesTabProps) {
  const t = useTranslations('stock');
  const dateTime = useDateTime();
  const fetchStock = useServerFn(listStock);
  return (
    <StockList
      queryKey={['stock', 'balances', locationId]}
      fetchPage={(cursor) => fetchStock({ data: { locationId, cursor } })}
      emptyText={t('empty.balances')}
      rowKey={(item) => item.variantId}
      head={
        <>
          <TableHead>{t('columns.product')}</TableHead>
          <TableHead>{t('columns.sku')}</TableHead>
          <TableHead className="text-right">{t('columns.physical')}</TableHead>
          <TableHead className="text-right">{t('columns.reserved')}</TableHead>
          <TableHead className="text-right">{t('columns.available')}</TableHead>
          <TableHead>{t('columns.updatedAt')}</TableHead>
          <TableHead>
            <span className="sr-only">{t('columns.actions')}</span>
          </TableHead>
        </>
      }
      row={(item) => (
        <>
          <TableCell className="font-medium">{item.productName}</TableCell>
          <TableCell>{item.sku}</TableCell>
          <TableCell className="text-right">{item.physicalQty}</TableCell>
          <TableCell className="text-right">{item.reservedQty}</TableCell>
          <TableCell className="text-right">{item.availableQty}</TableCell>
          <TableCell>{dateTime(item.updatedAt)}</TableCell>
          <TableCell className="whitespace-nowrap">
            <Button
              variant="link"
              size="sm"
              onClick={() => onOpenVariant('batches', item)}
            >
              {t('tabs.batches')}
            </Button>
            <Button
              variant="link"
              size="sm"
              onClick={() => onOpenVariant('movements', item)}
            >
              {t('tabs.movements')}
            </Button>
          </TableCell>
        </>
      )}
    />
  );
}

interface VariantTabProps extends TabProps {
  variantId: string | undefined;
  permissions: readonly Permission[];
}

/** Where a batch or movement came from: a link when the document has a screen the user may open, its type otherwise. */
function Source({
  source,
  permissions,
}: {
  source: { type: StockSourceType; id: string };
  permissions: readonly Permission[];
}) {
  const types = useTranslations('stock.sourceTypes');
  const link = sourceHref(source, permissions);
  if (!link) return <>{types(source.type)}</>;
  return (
    <Link {...link} className="underline-offset-4 hover:underline">
      {types(source.type)}
    </Link>
  );
}

export function BatchesTab({
  locationId,
  variantId,
  permissions,
}: VariantTabProps) {
  const t = useTranslations('stock');
  const dateTime = useDateTime();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const fetchBatches = useServerFn(listBatches);
  const showCosts = permissions.includes('inventory:costs');
  return (
    <StockList
      queryKey={['stock', 'batches', locationId, variantId]}
      fetchPage={(cursor) =>
        fetchBatches({ data: { locationId, variantId, cursor } })
      }
      emptyText={t('empty.batches')}
      rowKey={(item) => item.id}
      head={
        <>
          <TableHead>{t('columns.receivedAt')}</TableHead>
          <TableHead>{t('columns.product')}</TableHead>
          <TableHead>{t('columns.sku')}</TableHead>
          <TableHead className="text-right">{t('columns.received')}</TableHead>
          <TableHead className="text-right">{t('columns.remaining')}</TableHead>
          {showCosts && (
            <TableHead className="text-right">
              {t('columns.unitCost')}
            </TableHead>
          )}
          <TableHead>{t('columns.source')}</TableHead>
        </>
      }
      row={(item) => (
        <>
          <TableCell>{dateTime(item.receivedAt)}</TableCell>
          <TableCell className="font-medium">{item.productName}</TableCell>
          <TableCell>{item.sku}</TableCell>
          <TableCell className="text-right">{item.qtyReceived}</TableCell>
          <TableCell className="text-right">{item.qtyRemaining}</TableCell>
          {showCosts && (
            <TableCell className="text-right">
              {item.unitCost === null
                ? '—'
                : formatMoney(item.unitCost, currency)}
            </TableCell>
          )}
          <TableCell>
            <Source source={item.source} permissions={permissions} />
          </TableCell>
        </>
      )}
    />
  );
}

export function MovementsTab({
  locationId,
  variantId,
  permissions,
}: VariantTabProps) {
  const t = useTranslations('stock');
  const types = useTranslations('stock.movementTypes');
  const dateTime = useDateTime();
  const fetchMovements = useServerFn(listMovements);
  return (
    <StockList
      queryKey={['stock', 'movements', locationId, variantId]}
      fetchPage={(cursor) =>
        fetchMovements({ data: { locationId, variantId, cursor } })
      }
      emptyText={t('empty.movements')}
      rowKey={(item) => item.id}
      head={
        <>
          <TableHead>{t('columns.date')}</TableHead>
          <TableHead>{t('columns.product')}</TableHead>
          <TableHead>{t('columns.sku')}</TableHead>
          <TableHead>{t('columns.type')}</TableHead>
          <TableHead className="text-right">{t('columns.qty')}</TableHead>
          <TableHead className="text-right">{t('columns.qtyAfter')}</TableHead>
          <TableHead>{t('columns.source')}</TableHead>
          <TableHead>{t('columns.reason')}</TableHead>
        </>
      }
      row={(item) => (
        <>
          <TableCell>{dateTime(item.createdAt)}</TableCell>
          <TableCell className="font-medium">{item.productName}</TableCell>
          <TableCell>{item.sku}</TableCell>
          <TableCell>{types(item.type)}</TableCell>
          <TableCell className="text-right">
            {formatSignedQty(item.qty)}
          </TableCell>
          <TableCell className="text-right">{item.qtyAfter}</TableCell>
          <TableCell>
            <Source
              source={{ type: item.sourceType, id: item.sourceId }}
              permissions={permissions}
            />
          </TableCell>
          <TableCell>{item.reason ?? '—'}</TableCell>
        </>
      )}
    />
  );
}
