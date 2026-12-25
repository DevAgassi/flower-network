import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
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
import type { ContentKind } from '#/content/blocks';
import { ADDRESS_PREFIX, EDIT_ROUTE } from '#/content/kinds';
import { nativeName } from '#/i18n/native-name';
import {
  type ContentPageSummary,
  listContentPages,
} from '#/server/content.functions';
import { PageStatusBadge } from './page-status-badge';

/** Everything staff wrote of one kind, the newest first. */
export function ContentList({
  kind,
  actions,
  column,
}: {
  kind: ContentKind;
  actions: ReactNode;
  /** One more column of this kind. */
  column?: { title: string; cell: (page: ContentPageSummary) => ReactNode };
}) {
  const t = useTranslations('content.list');
  const common = useTranslations('common');
  const format = useFormatter();
  const list = useServerFn(listContentPages);
  const pages = useInfiniteQuery({
    queryKey: ['content', 'list', kind],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => list({ data: { kind, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t(`${kind}.title`)}</h1>
        <div className="flex gap-2">{actions}</div>
      </div>
      {pages.isPending ? null : pages.isError ? (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void pages.refetch()}>
            {common('retry')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground">{t(`${kind}.empty`)}</p>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t(`${kind}.column`)}</TableHead>
                <TableHead>{t('columns.address')}</TableHead>
                {column && <TableHead>{column.title}</TableHead>}
                <TableHead>{t('columns.status')}</TableHead>
                <TableHead>{t('columns.languages')}</TableHead>
                <TableHead>{t('columns.updated')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((page) => (
                <TableRow key={page.id}>
                  <TableCell className="font-medium">
                    <Link
                      to={EDIT_ROUTE[kind]}
                      params={{ id: page.id }}
                      className="underline-offset-4 hover:underline"
                    >
                      {page.title}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {ADDRESS_PREFIX[kind]}
                    {page.slug}
                  </TableCell>
                  {column && <TableCell>{column.cell(page)}</TableCell>}
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <PageStatusBadge page={page} />
                      {page.live && page.changed && (
                        <span className="text-muted-foreground text-sm">
                          {t('changed')}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    {page.locales.map(nativeName).join(', ') || '—'}
                  </TableCell>
                  <TableCell>
                    {format.dateTime(new Date(page.updatedAt), {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </TableCell>
                </TableRow>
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
      )}
    </div>
  );
}
