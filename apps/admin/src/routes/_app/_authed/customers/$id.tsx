import { Link, createFileRoute, notFound } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useLocale, useTranslations } from 'use-intl';
import { OrderLink } from '#/components/order-link';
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
import { getCustomer, listCustomerOrders } from '#/server/customers.functions';
import { listLocations } from '#/server/locations.functions';

export const Route = createFileRoute('/_app/_authed/customers/$id')({
  loader: async ({ params }) => {
    const [customer, locations] = await Promise.all([
      getCustomer({ data: { id: params.id } }),
      // Archived stores too: old orders still name them.
      listLocations({ data: { includeArchived: true } }),
    ]);
    if (!customer) throw notFound();
    return { customer, locations };
  },
  component: CustomerDetail,
});

function CustomerDetail() {
  const { customer, locations } = Route.useLoaderData();
  const t = useTranslations('customers');
  const common = useTranslations('common');
  const orderStates = useTranslations('pos.orders.states');
  const paymentStates = useTranslations('refunds.paymentStates');
  const channels = useTranslations('analytics.channels');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const uiLocale = useLocale();
  // The stored BCP 47 tag shown as a language name in the user's locale.
  const language = (tag: string) =>
    new Intl.DisplayNames([uiLocale], { type: 'language' }).of(tag) ?? tag;
  const currency = useCurrency();
  const list = useServerFn(listCustomerOrders);

  const orders = useInfiniteQuery({
    queryKey: ['customer-orders', customer.id],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({ data: { customerId: customer.id, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = orders.data?.pages.flatMap((page) => page.items) ?? [];
  const storeNames = new Map(locations.map((l) => [l.id, l.name]));

  const date = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium' });
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  const profile: [string, string][] = [
    [t('columns.name'), customer.name ?? '—'],
    [t('columns.email'), customer.email ?? '—'],
    [t('columns.phone'), customer.phone ?? '—'],
    [t('detail.verifiedPhone'), customer.verifiedPhone ?? '—'],
    [t('detail.language'), customer.locale ? language(customer.locale) : '—'],
    [t('columns.signedUp'), date(customer.createdAt)],
    [
      t('columns.lastSignIn'),
      customer.lastLoginAt ? dateTime(customer.lastLoginAt) : t('never'),
    ],
  ];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/customers">{common('back')}</Link>
        </Button>
        <h1 className="text-2xl font-semibold">
          {customer.name ?? customer.email ?? customer.verifiedPhone}
        </h1>
      </div>
      <dl className="grid max-w-xl grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        {profile.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t('detail.orders')}</h2>
        {orders.isPending ? null : orders.isError ? (
          <div className="flex items-center gap-2">
            <p className="text-destructive">{t('detail.ordersFailed')}</p>
            <Button variant="outline" onClick={() => void orders.refetch()}>
              {common('retry')}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <p className="text-muted-foreground">{t('detail.ordersEmpty')}</p>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('orders.number')}</TableHead>
                  <TableHead>{t('orders.placedAt')}</TableHead>
                  <TableHead>{t('orders.store')}</TableHead>
                  <TableHead>{t('orders.channel')}</TableHead>
                  <TableHead>{t('orders.state')}</TableHead>
                  <TableHead>{t('orders.paymentState')}</TableHead>
                  <TableHead className="text-right">
                    {t('orders.total')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((order) => (
                  <TableRow key={order.number}>
                    <TableCell className="font-medium">
                      <OrderLink number={order.number} />
                    </TableCell>
                    <TableCell>{dateTime(order.placedAt)}</TableCell>
                    <TableCell>
                      {storeNames.get(order.locationId) ?? '—'}
                    </TableCell>
                    <TableCell>{channels(order.channel)}</TableCell>
                    <TableCell>{orderStates(order.state)}</TableCell>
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
      </section>
    </div>
  );
}
