import { type FormEvent, useState } from 'react';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { z } from 'zod';
import { OrderLink } from '#/components/order-link';
import { RefundStateBadge } from '#/components/refund-state-badge';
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
import { REFUND_STATES } from '#/refunds/form';
import { listLocations } from '#/server/locations.functions';
import { listRefundDueOrders, listRefunds } from '#/server/refunds.functions';
import { listReturns } from '#/server/returns.functions';

const ORDER_NUMBER = /^R[0-9]{9}$/;

const searchSchema = z.object({
  view: z.enum(['due', 'returns']).optional().catch(undefined),
  state: z.enum(REFUND_STATES).optional().catch(undefined),
  locationId: z.uuid().optional().catch(undefined),
  orderNumber: z.string().regex(ORDER_NUMBER).optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/refunds/')({
  validateSearch: searchSchema,
  // Archived locations too: old refunds still name them.
  loader: () => listLocations({ data: { includeArchived: true } }),
  component: RefundsScreen,
});

/** Select values cannot be empty: this stands for "no filter". */
const ANY = '__any__';

function RefundsScreen() {
  const locations = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('refunds');
  const [orderNumber, setOrderNumber] = useState(search.orderNumber ?? '');
  const [orderNumberInvalid, setOrderNumberInvalid] = useState(false);

  const accessible = accessibleLocations(locations, me.locations);
  // A filter on an archived location (from the URL) keeps its name in the select.
  const selected = locations.find((l) => l.id === search.locationId);
  const locationOptions =
    selected && !accessible.some((l) => l.id === selected.id)
      ? [...accessible, selected]
      : accessible;
  const due = search.view === 'due';
  const returnsView = search.view === 'returns';
  const queue = due || returnsView;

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

  const filtered = Boolean(
    search.state || search.locationId || search.orderNumber,
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        {me.permissions.includes('payments:refund') && (
          <Button asChild>
            <Link to="/refunds/new">{t('add')}</Link>
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group">
        <Button
          variant={queue ? 'outline' : 'secondary'}
          aria-pressed={!queue}
          onClick={() => setSearch({ view: undefined })}
        >
          {t('views.all')}
        </Button>
        <Button
          variant={due ? 'secondary' : 'outline'}
          aria-pressed={due}
          onClick={() => setSearch({ view: 'due' })}
        >
          {t('views.due')}
        </Button>
        <Button
          variant={returnsView ? 'secondary' : 'outline'}
          aria-pressed={returnsView}
          onClick={() => setSearch({ view: 'returns' })}
        >
          {t('views.returns')}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!queue && (
          <Select
            value={search.state ?? ANY}
            onValueChange={(value) =>
              setSearch({
                state:
                  value === ANY
                    ? undefined
                    : (value as (typeof REFUND_STATES)[number]),
              })
            }
          >
            <SelectTrigger aria-label={t('filters.state')} className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>{t('filters.anyState')}</SelectItem>
              {REFUND_STATES.map((state) => (
                <SelectItem key={state} value={state}>
                  {t(`states.${state}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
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
        {!queue && (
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
        )}
        {filtered && (
          <Button
            variant="ghost"
            onClick={() => {
              setOrderNumber('');
              setOrderNumberInvalid(false);
              void navigate({
                search: search.view ? { view: search.view } : {},
              });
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
      {due ? (
        <DueOrders
          locationId={search.locationId}
          canRefund={me.permissions.includes('payments:refund')}
        />
      ) : returnsView ? (
        <DueReturns
          locationId={search.locationId}
          locations={locations}
          canRefund={me.permissions.includes('payments:refund')}
        />
      ) : (
        <RefundList search={search} filtered={filtered} />
      )}
    </div>
  );
}

function RefundList({
  search,
  filtered,
}: {
  search: z.infer<typeof searchSchema>;
  filtered: boolean;
}) {
  const t = useTranslations('refunds');
  const common = useTranslations('common');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const list = useServerFn(listRefunds);

  const query = {
    state: search.state,
    locationId: search.locationId,
    orderNumber: search.orderNumber,
  };
  const refunds = useInfiniteQuery({
    queryKey: ['refunds', query],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => list({ data: { ...query, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = refunds.data?.pages.flatMap((page) => page.items) ?? [];
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  if (refunds.isPending) return null;
  if (refunds.isError) {
    return (
      <div className="flex items-center gap-2">
        <p className="text-destructive">{t('loadFailed')}</p>
        <Button variant="outline" onClick={() => void refunds.refetch()}>
          {common('retry')}
        </Button>
      </div>
    );
  }
  if (items.length === 0) {
    return (
      <p className="text-muted-foreground">
        {filtered ? t('emptyFiltered') : t('empty')}
      </p>
    );
  }
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('columns.number')}</TableHead>
            <TableHead>{t('columns.order')}</TableHead>
            <TableHead className="text-right">{t('columns.amount')}</TableHead>
            <TableHead>{t('columns.reason')}</TableHead>
            <TableHead>{t('columns.method')}</TableHead>
            <TableHead>{t('columns.state')}</TableHead>
            <TableHead>{t('columns.createdAt')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((refund) => (
            <TableRow key={refund.id}>
              <TableCell className="font-medium">
                <Link
                  to="/refunds/$id"
                  params={{ id: refund.id }}
                  className="underline-offset-4 hover:underline"
                >
                  {refund.number}
                </Link>
              </TableCell>
              <TableCell>
                <OrderLink number={refund.orderNumber} />
              </TableCell>
              <TableCell className="text-right">
                {formatMoney(refund.amount, currency)}
              </TableCell>
              <TableCell>{t(`reasons.${refund.reason}`)}</TableCell>
              <TableCell>
                {t(`methods.${refund.paymentMethod}`)}
                {refund.paymentMethod === 'online_card'
                  ? ` (${refund.provider})`
                  : ''}
              </TableCell>
              <TableCell>
                <RefundStateBadge state={refund.state} />
              </TableCell>
              <TableCell>{dateTime(refund.createdAt)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {refunds.hasNextPage && (
        <div>
          <Button
            variant="outline"
            disabled={refunds.isFetchingNextPage}
            onClick={() => void refunds.fetchNextPage()}
          >
            {common('showMore')}
          </Button>
        </div>
      )}
    </>
  );
}

/** The "Refund due" view: orders that still owe the customer money. */
function DueOrders({
  locationId,
  canRefund,
}: {
  locationId: string | undefined;
  canRefund: boolean;
}) {
  const t = useTranslations('refunds');
  const orderStates = useTranslations('pos.orders.states');
  const common = useTranslations('common');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const list = useServerFn(listRefundDueOrders);

  const orders = useInfiniteQuery({
    queryKey: ['refund-due-orders', locationId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({ data: { locationId, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = orders.data?.pages.flatMap((page) => page.items) ?? [];

  if (orders.isPending) return null;
  if (orders.isError) {
    return (
      <div className="flex items-center gap-2">
        <p className="text-destructive">{t('due.loadFailed')}</p>
        <Button variant="outline" onClick={() => void orders.refetch()}>
          {common('retry')}
        </Button>
      </div>
    );
  }
  if (items.length === 0) {
    return <p className="text-muted-foreground">{t('due.empty')}</p>;
  }
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('columns.order')}</TableHead>
            <TableHead>{t('columns.orderState')}</TableHead>
            <TableHead>{t('columns.paymentState')}</TableHead>
            <TableHead className="text-right">{t('columns.paid')}</TableHead>
            <TableHead className="text-right">
              {t('columns.refunded')}
            </TableHead>
            <TableHead className="text-right">{t('columns.total')}</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((order) => (
            <TableRow key={order.number}>
              <TableCell className="font-medium">
                <OrderLink number={order.number} />
              </TableCell>
              <TableCell>{orderStates(order.state)}</TableCell>
              <TableCell>{t(`paymentStates.${order.paymentState}`)}</TableCell>
              <TableCell className="text-right">
                {formatMoney(order.paymentTotal, currency)}
              </TableCell>
              <TableCell className="text-right">
                {formatMoney(order.refundTotal, currency)}
              </TableCell>
              <TableCell className="text-right">
                {formatMoney(order.total, currency)}
              </TableCell>
              <TableCell>
                {canRefund && (
                  <Button asChild variant="outline" size="sm">
                    <Link to="/refunds/new" search={{ order: order.number }}>
                      {t('due.refund')}
                    </Link>
                  </Button>
                )}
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
  );
}

/** The "Returns awaiting a refund" view: received returns whose goods are not refunded yet. */
function DueReturns({
  locationId,
  locations,
  canRefund,
}: {
  locationId: string | undefined;
  locations: { id: string; name: string }[];
  canRefund: boolean;
}) {
  const t = useTranslations('refunds');
  const common = useTranslations('common');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const list = useServerFn(listReturns);

  const returns = useInfiniteQuery({
    queryKey: ['refund-due-returns', locationId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({ data: { refundDue: true, locationId, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = returns.data?.pages.flatMap((page) => page.items) ?? [];
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  if (returns.isPending) return null;
  if (returns.isError) {
    return (
      <div className="flex items-center gap-2">
        <p className="text-destructive">{t('dueReturns.loadFailed')}</p>
        <Button variant="outline" onClick={() => void returns.refetch()}>
          {common('retry')}
        </Button>
      </div>
    );
  }
  if (items.length === 0) {
    return <p className="text-muted-foreground">{t('dueReturns.empty')}</p>;
  }
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('dueReturns.columns.return')}</TableHead>
            <TableHead>{t('columns.order')}</TableHead>
            <TableHead>{t('dueReturns.columns.store')}</TableHead>
            <TableHead>{t('dueReturns.columns.receivedAt')}</TableHead>
            <TableHead className="text-right">
              {t('dueReturns.columns.value')}
            </TableHead>
            <TableHead className="text-right">
              {t('columns.refunded')}
            </TableHead>
            <TableHead className="text-right">
              {t('dueReturns.columns.due')}
            </TableHead>
            <TableHead />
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
                {locations.find((l) => l.id === ret.locationId)?.name ??
                  ret.locationId.slice(0, 8)}
              </TableCell>
              <TableCell>
                {ret.receivedAt ? dateTime(ret.receivedAt) : '—'}
              </TableCell>
              <TableCell className="text-right">
                {formatMoney(ret.refundValue, currency)}
              </TableCell>
              <TableCell className="text-right">
                {formatMoney(ret.refunded, currency)}
              </TableCell>
              <TableCell className="text-right">
                {formatMoney(ret.refundDue, currency)}
              </TableCell>
              <TableCell>
                {canRefund && (
                  <Button asChild variant="outline" size="sm">
                    <Link
                      to="/refunds/new"
                      search={{ order: ret.orderNumber, return: ret.id }}
                    >
                      {t('due.refund')}
                    </Link>
                  </Button>
                )}
              </TableCell>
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
  );
}
