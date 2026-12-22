import { Link, createFileRoute, notFound } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { OrderLink } from '#/components/order-link';
import { CloseShiftForm } from '#/components/shifts/close-shift-form';
import { ShiftReport } from '#/components/shifts/shift-report';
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
import { useCurrency } from '#/documents/currency';
import { signed } from '#/documents/money';
import { listLocations } from '#/server/locations.functions';
import {
  getCashShift,
  listShiftOperations,
} from '#/server/pos-shifts.functions';

export const Route = createFileRoute('/_app/_authed/pos/shifts/$id')({
  loader: async ({ params }) => {
    const [shift, locations] = await Promise.all([
      getCashShift({ data: { id: params.id } }),
      listLocations({ data: { includeArchived: true } }),
    ]);
    if (!shift) throw notFound();
    const store = locations.find((l) => l.id === shift.locationId);
    return { shift, storeName: store?.name ?? shift.locationId };
  },
  component: ShiftDetail,
});

function ShiftDetail() {
  const { shift, storeName } = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('shifts');
  const detail = useTranslations('shifts.detail');
  const report = useTranslations('shifts.report');
  const kinds = useTranslations('shifts.kinds');
  const methods = useTranslations('shifts.methods');
  const pos = useTranslations('pos');
  const common = useTranslations('common');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const router = useRouter();
  const list = useServerFn(listShiftOperations);
  const [closing, setClosing] = useState(false);
  const money = (amount: bigint | string) => formatMoney(amount, currency);
  const date = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  const operations = useInfiniteQuery({
    // The totals changing (a close) reloads the operations as well.
    queryKey: ['pos-shift-operations', shift.id, shift.summary.expectedCash],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({ data: { shiftId: shift.id, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = operations.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Link
          to="/pos/shifts"
          className="text-muted-foreground text-sm underline-offset-4 hover:underline"
        >
          {detail('back')}
        </Link>
        <h1 className="text-2xl font-semibold">
          {detail('title', { store: storeName })}
        </h1>
        <p className="text-muted-foreground">
          {detail('opened', {
            when: date(shift.openedAt),
            name: shift.openedBy.name,
          })}
        </p>
        {shift.closedAt && shift.closedBy ? (
          <p className="text-muted-foreground">
            {detail('closed', {
              when: date(shift.closedAt),
              name: shift.closedBy.name,
            })}
          </p>
        ) : (
          <Badge className="self-start">{t('states.open')}</Badge>
        )}
        {me.permissions.includes('fiscal:read') && (
          <Link
            to="/fiscal"
            search={{ cashShiftId: shift.id }}
            className="text-sm underline underline-offset-4"
          >
            {detail('fiscalDocuments')}
          </Link>
        )}
      </div>

      <section className="flex flex-col gap-2" aria-labelledby="shift-report">
        <h2 id="shift-report" className="text-lg font-medium">
          {shift.closedAt ? report('zTitle') : report('xTitle')}
        </h2>
        <ShiftReport shift={shift} />
        {!shift.closedAt &&
          (closing ? (
            <CloseShiftForm
              shiftId={shift.id}
              onClosed={() => void router.invalidate()}
              onAlreadyClosed={() => void router.invalidate()}
              onCancel={() => setClosing(false)}
            />
          ) : (
            <Button className="self-start" onClick={() => setClosing(true)}>
              {detail('close')}
            </Button>
          ))}
      </section>

      <section className="flex flex-col gap-2" aria-labelledby="shift-ops">
        <h2 id="shift-ops" className="text-lg font-medium">
          {detail('operations')}
        </h2>
        {operations.isPending ? null : operations.isError ? (
          <div className="flex items-center gap-2">
            <p className="text-destructive">{detail('operationsFailed')}</p>
            <Button variant="outline" onClick={() => void operations.refetch()}>
              {common('retry')}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <p className="text-muted-foreground">{detail('noOperations')}</p>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{detail('columns.time')}</TableHead>
                  <TableHead>{detail('columns.kind')}</TableHead>
                  <TableHead>{detail('columns.method')}</TableHead>
                  <TableHead>{detail('columns.amount')}</TableHead>
                  <TableHead>{detail('columns.reason')}</TableHead>
                  <TableHead>{detail('columns.order')}</TableHead>
                  <TableHead>{detail('columns.user')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((operation) => (
                  <TableRow key={operation.id}>
                    <TableCell>{date(operation.createdAt)}</TableCell>
                    <TableCell>{kinds(operation.kind)}</TableCell>
                    <TableCell>{methods(operation.method)}</TableCell>
                    <TableCell>
                      {operation.kind === 'cash_out' ||
                      (operation.kind === 'refund' &&
                        operation.method === 'cash')
                        ? '−'
                        : ''}
                      {money(operation.amount)}
                      {BigInt(operation.cashRounding) !== 0n && (
                        <span className="text-muted-foreground ml-2 text-sm">
                          {pos('cashRounding', {
                            amount: signed(
                              BigInt(operation.cashRounding),
                              (amount) => money(amount),
                            ),
                          })}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>{operation.reason ?? ''}</TableCell>
                    {/* No admin order page exists yet: the number is plain text. */}
                    <TableCell>
                      {operation.orderNumber && (
                        <OrderLink number={operation.orderNumber} />
                      )}
                    </TableCell>
                    <TableCell>{operation.user.name}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {operations.hasNextPage && (
              <div>
                <Button
                  variant="outline"
                  disabled={operations.isFetchingNextPage}
                  onClick={() => void operations.fetchNextPage()}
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
