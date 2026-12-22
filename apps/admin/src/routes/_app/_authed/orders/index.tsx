import type { FormEvent } from 'react';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { z } from 'zod';
import { OrderLink } from '#/components/order-link';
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
import { ORDER_CHANNELS, ORDER_STATES } from '#/orders/actions';
import { listLocations } from '#/server/locations.functions';
import { listOrders } from '#/server/orders.functions';

const searchSchema = z.object({
  q: z.string().trim().min(1).max(100).optional().catch(undefined),
  locationId: z.uuid().optional().catch(undefined),
  state: z.enum(ORDER_STATES).optional().catch(undefined),
  channel: z.enum(ORDER_CHANNELS).optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/orders/')({
  validateSearch: searchSchema,
  // Archived stores too: old orders still name them.
  loader: () => listLocations({ data: { includeArchived: true } }),
  component: OrderList,
});

/** Select values cannot be empty: this stands for "no filter". */
const ANY = '__any__';

function OrderList() {
  const locations = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('orders');
  const common = useTranslations('common');
  const states = useTranslations('pos.orders.states');
  const paymentStates = useTranslations('refunds.paymentStates');
  const channels = useTranslations('analytics.channels');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const list = useServerFn(listOrders);

  const accessible = accessibleLocations(locations, me.locations);
  // A filter on an archived store (from the URL) keeps its name in the select.
  const selected = locations.find((l) => l.id === search.locationId);
  const locationOptions =
    selected && !accessible.some((l) => l.id === selected.id)
      ? [...accessible, selected]
      : accessible;
  const storeNames = new Map(locations.map((l) => [l.id, l.name]));

  const query = {
    q: search.q,
    locationId: search.locationId,
    state: search.state,
    channel: search.channel,
  };
  const orders = useInfiniteQuery({
    queryKey: ['orders', query],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => list({ data: { ...query, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = orders.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = Object.values(query).some((value) => value !== undefined);

  function setSearch(next: Partial<typeof search>) {
    void navigate({ search: (current) => ({ ...current, ...next }) });
  }

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get('q');
    setSearch({ q: (typeof value === 'string' && value.trim()) || undefined });
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <div className="flex flex-wrap items-center gap-2">
        {/* Remounted when the URL query changes, so the input follows it. */}
        <form
          key={`search:${search.q ?? ''}`}
          onSubmit={onSearch}
          className="w-full max-w-sm"
        >
          <Input
            type="search"
            name="q"
            defaultValue={search.q ?? ''}
            maxLength={100}
            placeholder={t('search')}
            aria-label={t('search')}
          />
        </form>
        <Select
          value={search.locationId ?? ANY}
          onValueChange={(value) =>
            setSearch({ locationId: value === ANY ? undefined : value })
          }
        >
          <SelectTrigger aria-label={t('filters.store')} className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('filters.anyStore')}</SelectItem>
            {locationOptions.map((location) => (
              <SelectItem key={location.id} value={location.id}>
                {location.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={search.state ?? ANY}
          onValueChange={(value) =>
            setSearch({
              state: ORDER_STATES.find((state) => state === value),
            })
          }
        >
          <SelectTrigger aria-label={t('filters.state')} className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('filters.anyState')}</SelectItem>
            {ORDER_STATES.map((state) => (
              <SelectItem key={state} value={state}>
                {states(state)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={search.channel ?? ANY}
          onValueChange={(value) =>
            setSearch({
              channel: ORDER_CHANNELS.find((channel) => channel === value),
            })
          }
        >
          <SelectTrigger aria-label={t('filters.channel')} className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('filters.anyChannel')}</SelectItem>
            {ORDER_CHANNELS.map((channel) => (
              <SelectItem key={channel} value={channel}>
                {channels(channel)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {filtered && (
          <Button variant="ghost" onClick={() => void navigate({ search: {} })}>
            {t('filters.clear')}
          </Button>
        )}
      </div>
      {orders.isPending ? null : orders.isError ? (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void orders.refetch()}>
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
                <TableHead>{t('columns.placedAt')}</TableHead>
                <TableHead>{t('columns.store')}</TableHead>
                <TableHead>{t('columns.buyer')}</TableHead>
                <TableHead>{t('columns.channel')}</TableHead>
                <TableHead>{t('columns.state')}</TableHead>
                <TableHead>{t('columns.payment')}</TableHead>
                <TableHead className="text-right">
                  {t('columns.total')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((order) => (
                <TableRow key={order.number}>
                  <TableCell className="font-medium">
                    <OrderLink number={order.number} />
                  </TableCell>
                  <TableCell>
                    {format.dateTime(new Date(order.placedAt), {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </TableCell>
                  <TableCell>
                    {storeNames.get(order.locationId) ?? '—'}
                  </TableCell>
                  <TableCell>{order.contactName ?? '—'}</TableCell>
                  <TableCell>{channels(order.channel)}</TableCell>
                  <TableCell>{states(order.state)}</TableCell>
                  <TableCell>{paymentStates(order.paymentState)}</TableCell>
                  <TableCell className="text-right">
                    {formatMoney(order.total, currency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {orders.hasNextPage && (
            <div>
              <Button
                variant="outline"
                disabled={orders.isFetchingNextPage}
                onClick={() => void orders.fetchNextPage()}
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
