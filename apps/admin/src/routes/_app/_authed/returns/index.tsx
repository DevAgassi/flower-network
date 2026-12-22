import { type FormEvent, useState } from 'react';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { z } from 'zod';
import { OrderLink } from '#/components/order-link';
import { ReturnStateBadge } from '#/components/return-state-badge';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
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
import { listReturns } from '#/server/returns.functions';

const STATES = ['authorized', 'received', 'cancelled'] as const;
const ORDER_NUMBER = /^R[0-9]{9}$/;

const searchSchema = z.object({
  state: z.enum(STATES).optional().catch(undefined),
  locationId: z.uuid().optional().catch(undefined),
  orderNumber: z.string().regex(ORDER_NUMBER).optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/returns/')({
  validateSearch: searchSchema,
  // Archived locations too: old returns still name them.
  loader: () => listLocations({ data: { includeArchived: true } }),
  component: ReturnList,
});

/** Select values cannot be empty: this stands for "no filter". */
const ANY = '__any__';

function ReturnList() {
  const locations = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('returns');
  const common = useTranslations('common');
  const reasons = useTranslations('returns.reasons');
  const states = useTranslations('returns.states');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const list = useServerFn(listReturns);
  const [orderNumber, setOrderNumber] = useState(search.orderNumber ?? '');
  const [orderNumberInvalid, setOrderNumberInvalid] = useState(false);

  const returns = useInfiniteQuery({
    queryKey: ['returns', search],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({ data: { ...search, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = returns.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = Boolean(
    search.state || search.locationId || search.orderNumber,
  );
  const accessible = accessibleLocations(locations, me.locations);
  // A filter on an archived location (from the URL) keeps its name in the select.
  const selected = locations.find((l) => l.id === search.locationId);
  const locationOptions =
    selected && !accessible.some((l) => l.id === selected.id)
      ? [...accessible, selected]
      : accessible;
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  function setSearch(next: Partial<typeof search>) {
    void navigate({ search: (current) => ({ ...current, ...next }) });
  }

  function applyOrderNumber(event: FormEvent) {
    event.preventDefault();
    const value = orderNumber.trim().toUpperCase();
    if (value === '') {
      setOrderNumberInvalid(false);
      setSearch({ orderNumber: undefined });
    } else if (ORDER_NUMBER.test(value)) {
      setOrderNumberInvalid(false);
      setSearch({ orderNumber: value });
    } else {
      setOrderNumberInvalid(true);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        {me.permissions.includes('orders:return') && (
          <Button asChild>
            <Link to="/returns/new">{t('add')}</Link>
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={search.state ?? ANY}
          onValueChange={(value) =>
            setSearch({
              state:
                value === ANY ? undefined : (value as (typeof STATES)[number]),
            })
          }
        >
          <SelectTrigger aria-label={t('filters.state')} className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('filters.anyState')}</SelectItem>
            {STATES.map((state) => (
              <SelectItem key={state} value={state}>
                {states(state)}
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
        <form onSubmit={applyOrderNumber} className="flex items-center gap-2">
          <Input
            aria-label={t('filters.orderNumber')}
            aria-invalid={orderNumberInvalid}
            placeholder={t('filters.orderNumberPlaceholder')}
            className="w-48"
            value={orderNumber}
            onChange={(event) => setOrderNumber(event.target.value)}
          />
          <Button type="submit" variant="outline">
            {t('filters.apply')}
          </Button>
        </form>
        {filtered && (
          <Button
            variant="ghost"
            onClick={() => {
              setOrderNumber('');
              setOrderNumberInvalid(false);
              void navigate({ search: {} });
            }}
          >
            {t('filters.clear')}
          </Button>
        )}
      </div>
      {orderNumberInvalid && (
        <p role="alert" className="text-destructive text-sm">
          {t('filters.orderNumberInvalid')}
        </p>
      )}
      {returns.isPending ? null : returns.isError ? (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void returns.refetch()}>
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
                <TableHead>{t('columns.order')}</TableHead>
                <TableHead>{t('columns.state')}</TableHead>
                <TableHead>{t('columns.reason')}</TableHead>
                <TableHead>{t('columns.items')}</TableHead>
                <TableHead className="text-right">
                  {t('columns.totalCost')}
                </TableHead>
                <TableHead>{t('columns.createdAt')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((ret) => (
                <TableRow key={ret.id}>
                  <TableCell className="font-medium">
                    <Link
                      to="/returns/$id"
                      params={{ id: ret.id }}
                      className="underline-offset-4 hover:underline"
                    >
                      {ret.number}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <OrderLink number={ret.orderNumber} />
                  </TableCell>
                  <TableCell>
                    <ReturnStateBadge state={ret.state} />
                  </TableCell>
                  <TableCell>{reasons(ret.reason)}</TableCell>
                  <TableCell>{ret.itemCount}</TableCell>
                  <TableCell className="text-right">
                    {ret.totalCost === null
                      ? '—'
                      : formatMoney(ret.totalCost, currency)}
                  </TableCell>
                  <TableCell>{dateTime(ret.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {returns.hasNextPage && (
            <div>
              <Button
                variant="outline"
                disabled={returns.isFetchingNextPage}
                onClick={() => void returns.fetchNextPage()}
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
