import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { z } from 'zod';
import { Badge } from '#/components/ui/badge';
import { Button } from '#/components/ui/button';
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
import { useCurrency } from '#/documents/currency';
import { accessibleLocations } from '#/locations/accessible';
import { differenceKind, signedAmount } from '#/pos/shift';
import { listLocations } from '#/server/locations.functions';
import { listCashShifts } from '#/server/pos-shifts.functions';

const searchSchema = z.object({
  store: z.uuid().optional().catch(undefined),
  state: z.enum(['open', 'closed']).optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/pos/shifts/')({
  validateSearch: searchSchema,
  // Archived stores too: their shifts stay in the history.
  loader: () => listLocations({ data: { includeArchived: true } }),
  component: ShiftList,
});

function ShiftList() {
  const locations = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('shifts');
  const common = useTranslations('common');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const money = (amount: bigint | string) => formatMoney(amount, currency);
  const list = useServerFn(listCashShifts);

  // Stores the user may filter by: the same source as the /pos selector, plus archived ones with history.
  const stores = locations.filter(
    (location) =>
      location.kind === 'store' &&
      (me.locations === 'all' || me.locations.includes(location.id)),
  );
  const activeIds = new Set(
    accessibleLocations(locations, me.locations).map((l) => l.id),
  );
  const names = new Map(locations.map((l) => [l.id, l.name]));
  const store = stores.find((candidate) => candidate.id === search.store);

  const shifts = useInfiniteQuery({
    queryKey: ['pos-shifts', store?.id ?? null, search.state ?? null],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({
        data: {
          locationId: store?.id,
          state: search.state,
          cursor: pageParam,
        },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = shifts.data?.pages.flatMap((page) => page.items) ?? [];
  const date = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });
  const filtered = store !== undefined || search.state !== undefined;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <Label htmlFor="shifts-store">{t('store')}</Label>
          <Select
            value={store?.id ?? 'all'}
            onValueChange={(value) =>
              void navigate({
                search: (prev) => ({
                  ...prev,
                  store: value === 'all' ? undefined : value,
                }),
              })
            }
          >
            <SelectTrigger id="shifts-store" className="w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('allStores')}</SelectItem>
              {stores.map((candidate) => (
                <SelectItem key={candidate.id} value={candidate.id}>
                  {candidate.name}
                  {activeIds.has(candidate.id) ? '' : ` (${t('archived')})`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="shifts-state">{t('filters.state')}</Label>
          <Select
            value={search.state ?? 'all'}
            onValueChange={(value) =>
              void navigate({
                search: (prev) => ({
                  ...prev,
                  state:
                    value === 'open' || value === 'closed' ? value : undefined,
                }),
              })
            }
          >
            <SelectTrigger id="shifts-state" className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('filters.all')}</SelectItem>
              <SelectItem value="open">{t('states.open')}</SelectItem>
              <SelectItem value="closed">{t('states.closed')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      {shifts.isPending ? null : shifts.isError ? (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void shifts.refetch()}>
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
                <TableHead>{t('columns.opened')}</TableHead>
                {!store && <TableHead>{t('columns.store')}</TableHead>}
                <TableHead>{t('columns.closed')}</TableHead>
                <TableHead>{t('columns.openedBy')}</TableHead>
                <TableHead>{t('columns.closedBy')}</TableHead>
                <TableHead>{t('columns.opening')}</TableHead>
                <TableHead>{t('columns.expected')}</TableHead>
                <TableHead>{t('columns.counted')}</TableHead>
                <TableHead>{t('columns.difference')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((shift) => {
                const kind = differenceKind(shift.summary.difference);
                return (
                  <TableRow key={shift.id}>
                    <TableCell className="font-medium">
                      <Link
                        to="/pos/shifts/$id"
                        params={{ id: shift.id }}
                        className="underline-offset-4 hover:underline"
                      >
                        {date(shift.openedAt)}
                      </Link>
                    </TableCell>
                    {!store && (
                      <TableCell>
                        {names.get(shift.locationId) ?? shift.locationId}
                      </TableCell>
                    )}
                    <TableCell>
                      {shift.closedAt ? (
                        date(shift.closedAt)
                      ) : (
                        <Badge>{t('states.open')}</Badge>
                      )}
                    </TableCell>
                    <TableCell>{shift.openedBy.name}</TableCell>
                    <TableCell>{shift.closedBy?.name ?? ''}</TableCell>
                    <TableCell>{money(shift.openingCash)}</TableCell>
                    <TableCell>{money(shift.summary.expectedCash)}</TableCell>
                    <TableCell>
                      {shift.countedCash === null
                        ? ''
                        : money(shift.countedCash)}
                    </TableCell>
                    <TableCell
                      className={
                        kind === 'short'
                          ? 'text-destructive font-semibold'
                          : kind === 'surplus'
                            ? 'font-semibold'
                            : undefined
                      }
                    >
                      {shift.summary.difference === null
                        ? ''
                        : signedAmount(shift.summary.difference, money)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {shifts.hasNextPage && (
            <div>
              <Button
                variant="outline"
                disabled={shifts.isFetchingNextPage}
                onClick={() => void shifts.fetchNextPage()}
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
