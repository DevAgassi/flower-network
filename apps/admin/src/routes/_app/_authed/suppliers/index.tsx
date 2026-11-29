import type { FormEvent } from 'react';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { z } from 'zod';
import { Badge } from '#/components/ui/badge';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { Switch } from '#/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { listSuppliers } from '#/server/suppliers.functions';

const searchSchema = z.object({
  q: z.string().trim().min(1).max(100).optional().catch(undefined),
  includeArchived: z.literal(true).optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/suppliers/')({
  validateSearch: searchSchema,
  component: SupplierList,
});

function SupplierList() {
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('suppliers');
  const common = useTranslations('common');
  const statuses = useTranslations('suppliers.statuses');
  const list = useServerFn(listSuppliers);

  const suppliers = useInfiniteQuery({
    queryKey: ['suppliers', search],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({
        data: {
          q: search.q,
          includeArchived: search.includeArchived === true,
          cursor: pageParam,
        },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = suppliers.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = Boolean(search.q);

  function setSearch(next: Partial<typeof search>) {
    void navigate({ search: (current) => ({ ...current, ...next }) });
  }

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = new FormData(event.currentTarget).get('q');
    setSearch({ q: (typeof query === 'string' && query.trim()) || undefined });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        {me.permissions.includes('procurement:manage') && (
          <Button asChild>
            <Link to="/suppliers/new">{t('add')}</Link>
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-4">
        {/* Remounted when the URL query changes, so the input follows it. */}
        <form
          key={`search:${search.q ?? ''}`}
          onSubmit={onSearch}
          className="w-full max-w-xs"
        >
          <Input
            type="search"
            name="q"
            defaultValue={search.q ?? ''}
            maxLength={100}
            placeholder={t('filters.search')}
            aria-label={t('filters.search')}
          />
        </form>
        <div className="flex items-center gap-2">
          <Switch
            id="suppliers-archived"
            checked={search.includeArchived === true}
            onCheckedChange={(checked) =>
              setSearch({ includeArchived: checked ? true : undefined })
            }
          />
          <Label htmlFor="suppliers-archived">
            {t('filters.showArchived')}
          </Label>
        </div>
      </div>
      {suppliers.isPending ? null : suppliers.isError ? (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void suppliers.refetch()}>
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
                <TableHead>{t('columns.name')}</TableHead>
                <TableHead>{t('columns.taxId')}</TableHead>
                <TableHead>{t('columns.contact')}</TableHead>
                <TableHead>{t('columns.phone')}</TableHead>
                <TableHead>{t('columns.status')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((supplier) => (
                <TableRow key={supplier.id}>
                  <TableCell className="font-medium">
                    <Link
                      to="/suppliers/$id"
                      params={{ id: supplier.id }}
                      className="underline-offset-4 hover:underline"
                    >
                      {supplier.name}
                    </Link>
                  </TableCell>
                  <TableCell>{supplier.taxId ?? '—'}</TableCell>
                  <TableCell>{supplier.contactName ?? '—'}</TableCell>
                  <TableCell>{supplier.phone ?? '—'}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        supplier.status === 'active' ? 'secondary' : 'outline'
                      }
                    >
                      {statuses(supplier.status)}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {suppliers.hasNextPage && (
            <div>
              <Button
                variant="outline"
                disabled={suppliers.isFetchingNextPage}
                onClick={() => void suppliers.fetchNextPage()}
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
