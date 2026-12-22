import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { z } from 'zod';
import { FiscalStateBadge } from '#/components/fiscal-state-badge';
import { OrderLink } from '#/components/order-link';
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
import {
  FISCAL_KINDS,
  FISCAL_REGISTERS,
  FISCAL_STATES,
  hasFilters,
  pickFilter,
  showsRetryInfo,
  withoutScope,
} from '#/fiscal/filters';
import { accessibleLocations } from '#/locations/accessible';
import { listFiscalDocuments } from '#/server/fiscal.functions';
import { listLocations } from '#/server/locations.functions';

const searchSchema = z.object({
  locationId: z.uuid().optional().catch(undefined),
  cashShiftId: z.uuid().optional().catch(undefined),
  onlineShiftId: z.uuid().optional().catch(undefined),
  register: z.enum(FISCAL_REGISTERS).optional().catch(undefined),
  orderId: z.uuid().optional().catch(undefined),
  state: z.enum(FISCAL_STATES).optional().catch(undefined),
  kind: z.enum(FISCAL_KINDS).optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/fiscal/')({
  validateSearch: searchSchema,
  // Archived stores too: their documents stay in the history.
  loader: () => listLocations({ data: { includeArchived: true } }),
  component: FiscalList,
});

function FiscalList() {
  const locations = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('fiscal');
  const common = useTranslations('common');
  const kinds = useTranslations('fiscal.kinds');
  const methods = useTranslations('fiscal.methods');
  const registers = useTranslations('fiscal.registers');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const list = useServerFn(listFiscalDocuments);

  const stores = locations.filter(
    (location) =>
      location.kind === 'store' &&
      (me.locations === 'all' || me.locations.includes(location.id)),
  );
  const activeIds = new Set(
    accessibleLocations(locations, me.locations).map((l) => l.id),
  );
  const names = new Map(locations.map((l) => [l.id, l.name]));
  const store = stores.find((candidate) => candidate.id === search.locationId);

  const documents = useInfiniteQuery({
    queryKey: [
      'fiscal-documents',
      store?.id ?? null,
      search.cashShiftId ?? null,
      search.onlineShiftId ?? null,
      search.register ?? null,
      search.orderId ?? null,
      search.state ?? null,
      search.kind ?? null,
    ],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({
        data: {
          locationId: store?.id,
          cashShiftId: search.cashShiftId,
          onlineShiftId: search.onlineShiftId,
          register: search.register,
          orderId: search.orderId,
          state: search.state,
          kind: search.kind,
          cursor: pageParam,
        },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = documents.data?.pages.flatMap((page) => page.items) ?? [];
  const date = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });
  const filtered = hasFilters(search);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <Label htmlFor="fiscal-store">{t('filters.store')}</Label>
          <Select
            value={store?.id ?? 'all'}
            onValueChange={(value) =>
              void navigate({
                search: (prev) => ({
                  ...prev,
                  locationId: value === 'all' ? undefined : value,
                }),
              })
            }
          >
            <SelectTrigger id="fiscal-store" className="w-64">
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
          <Label htmlFor="fiscal-register">{t('filters.register')}</Label>
          <Select
            value={search.register ?? 'all'}
            onValueChange={(value) =>
              void navigate({
                search: (prev) => ({
                  ...prev,
                  register: pickFilter(value, FISCAL_REGISTERS),
                }),
              })
            }
          >
            <SelectTrigger id="fiscal-register" className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('filters.anyRegister')}</SelectItem>
              {FISCAL_REGISTERS.map((register) => (
                <SelectItem key={register} value={register}>
                  {registers(register)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="fiscal-state">{t('filters.state')}</Label>
          <Select
            value={search.state ?? 'all'}
            onValueChange={(value) =>
              void navigate({
                search: (prev) => ({
                  ...prev,
                  state: pickFilter(value, FISCAL_STATES),
                }),
              })
            }
          >
            <SelectTrigger id="fiscal-state" className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('filters.anyState')}</SelectItem>
              {FISCAL_STATES.map((state) => (
                <SelectItem key={state} value={state}>
                  {t(`states.${state}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="fiscal-kind">{t('filters.kind')}</Label>
          <Select
            value={search.kind ?? 'all'}
            onValueChange={(value) =>
              void navigate({
                search: (prev) => ({
                  ...prev,
                  kind: pickFilter(value, FISCAL_KINDS),
                }),
              })
            }
          >
            <SelectTrigger id="fiscal-kind" className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('filters.anyKind')}</SelectItem>
              {FISCAL_KINDS.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {kinds(kind)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {(search.cashShiftId || search.onlineShiftId || search.orderId) && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {search.cashShiftId && (
            <span>
              {t('filters.activeShift')}{' '}
              <Link
                to="/pos/shifts/$id"
                params={{ id: search.cashShiftId }}
                className="underline underline-offset-4"
              >
                {search.cashShiftId.slice(0, 8)}
              </Link>
            </span>
          )}
          {search.onlineShiftId && (
            <span>
              {t('filters.activeOnlineShift')}{' '}
              {search.onlineShiftId.slice(0, 8)}
            </span>
          )}
          {search.orderId && (
            <span>
              {t('filters.activeOrder')} {search.orderId.slice(0, 8)}
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void navigate({
                search: (prev) => withoutScope(prev),
              })
            }
          >
            {t('filters.clear')}
          </Button>
        </div>
      )}
      {documents.isPending ? null : documents.isError ? (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void documents.refetch()}>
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
                <TableHead>{t('columns.time')}</TableHead>
                {!store && <TableHead>{t('columns.store')}</TableHead>}
                <TableHead>{t('columns.register')}</TableHead>
                <TableHead>{t('columns.kind')}</TableHead>
                <TableHead>{t('columns.order')}</TableHead>
                <TableHead>{t('columns.method')}</TableHead>
                <TableHead>{t('columns.amount')}</TableHead>
                <TableHead>{t('columns.state')}</TableHead>
                <TableHead>{t('columns.fiscalNumber')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((document) => (
                <TableRow key={document.id}>
                  <TableCell className="font-medium">
                    <Link
                      to="/fiscal/$id"
                      params={{ id: document.id }}
                      className="underline-offset-4 hover:underline"
                    >
                      {date(document.createdAt)}
                    </Link>
                  </TableCell>
                  {!store && (
                    <TableCell>
                      {document.locationId === null
                        ? '—'
                        : (names.get(document.locationId) ??
                          document.locationId)}
                    </TableCell>
                  )}
                  <TableCell>{registers(document.register)}</TableCell>
                  <TableCell>{kinds(document.kind)}</TableCell>
                  <TableCell>
                    {document.orderNumber && (
                      <OrderLink number={document.orderNumber} />
                    )}
                  </TableCell>
                  <TableCell>
                    {document.method ? methods(document.method) : ''}
                  </TableCell>
                  <TableCell>
                    {document.amount === null
                      ? ''
                      : formatMoney(document.amount, currency)}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      <FiscalStateBadge state={document.state} />
                      {showsRetryInfo(document) && (
                        <span className="text-muted-foreground text-xs">
                          {t('attempts', { count: document.attempts })}
                          {document.lastError ? `: ${document.lastError}` : ''}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>{document.fiscalNumber ?? ''}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {documents.hasNextPage && (
            <div>
              <Button
                variant="outline"
                disabled={documents.isFetchingNextPage}
                onClick={() => void documents.fetchNextPage()}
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
