import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useFormatter, useNow, useTranslations } from 'use-intl';
import { z } from 'zod';
import { Badge } from '#/components/ui/badge';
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
import { promotionStatus } from '#/promotions/status';
import { listPromotions } from '#/server/promotions.functions';

const searchSchema = z.object({
  active: z.enum(['true', 'false']).optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/promotions/')({
  validateSearch: searchSchema,
  component: PromotionList,
});

function PromotionList() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('promotions');
  const common = useTranslations('common');
  const statuses = useTranslations('promotions.statuses');
  const format = useFormatter();
  const list = useServerFn(listPromotions);

  const promotions = useInfiniteQuery({
    queryKey: ['promotions', search],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({
        data: {
          active:
            search.active === undefined ? undefined : search.active === 'true',
          cursor: pageParam,
        },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = promotions.data?.pages.flatMap((page) => page.items) ?? [];
  const now = useNow();
  const date = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  function period(startsAt: string | null, expiresAt: string | null): string {
    if (startsAt && expiresAt) {
      return t('period.range', { start: date(startsAt), end: date(expiresAt) });
    }
    if (startsAt) return t('period.from', { start: date(startsAt) });
    if (expiresAt) return t('period.until', { end: date(expiresAt) });
    return t('period.always');
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <Button asChild>
          <Link to="/promotions/new">{t('add')}</Link>
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Select
          value={search.active ?? 'all'}
          onValueChange={(value) =>
            void navigate({
              search: {
                active:
                  value === 'true' || value === 'false' ? value : undefined,
              },
            })
          }
        >
          <SelectTrigger aria-label={t('filters.label')} className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('filters.all')}</SelectItem>
            <SelectItem value="true">{t('filters.active')}</SelectItem>
            <SelectItem value="false">{t('filters.inactive')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {promotions.isPending ? null : promotions.isError ? (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void promotions.refetch()}>
            {common('retry')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground">
          {search.active ? t('emptyFiltered') : t('empty')}
        </p>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.name')}</TableHead>
                <TableHead>{t('columns.status')}</TableHead>
                <TableHead>{t('columns.period')}</TableHead>
                <TableHead>{t('columns.usage')}</TableHead>
                <TableHead>{t('columns.codes')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((promotion) => {
                const status = promotionStatus(promotion, now);
                return (
                  <TableRow key={promotion.id}>
                    <TableCell className="font-medium">
                      <Link
                        to="/promotions/$id"
                        params={{ id: promotion.id }}
                        className="underline-offset-4 hover:underline"
                      >
                        {promotion.name}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={status === 'running' ? 'default' : 'outline'}
                      >
                        {statuses(status)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {period(promotion.startsAt, promotion.expiresAt)}
                    </TableCell>
                    <TableCell>
                      {promotion.usageLimit === null
                        ? t('usageUnlimited', { count: promotion.usageCount })
                        : t('usage', {
                            count: promotion.usageCount,
                            limit: promotion.usageLimit,
                          })}
                    </TableCell>
                    <TableCell>{promotion.codeCount}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {promotions.hasNextPage && (
            <div>
              <Button
                variant="outline"
                disabled={promotions.isFetchingNextPage}
                onClick={() => void promotions.fetchNextPage()}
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
