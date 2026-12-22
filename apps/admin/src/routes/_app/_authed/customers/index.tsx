import type { FormEvent } from 'react';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'use-intl';
import { z } from 'zod';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { listCustomers } from '#/server/customers.functions';

const searchSchema = z.object({
  q: z.string().trim().min(1).max(100).optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/customers/')({
  validateSearch: searchSchema,
  component: CustomerList,
});

function CustomerList() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('customers');
  const common = useTranslations('common');
  const format = useFormatter();
  const list = useServerFn(listCustomers);

  const customers = useInfiniteQuery({
    queryKey: ['customers', search.q ?? null],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({ data: { q: search.q, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = customers.data?.pages.flatMap((page) => page.items) ?? [];

  const date = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium' });
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = new FormData(event.currentTarget).get('q');
    void navigate({
      search: { q: (typeof query === 'string' && query.trim()) || undefined },
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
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
          placeholder={t('search')}
          aria-label={t('search')}
        />
      </form>
      {customers.isPending ? null : customers.isError ? (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void customers.refetch()}>
            {common('retry')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground">
          {search.q ? t('emptyFiltered') : t('empty')}
        </p>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.name')}</TableHead>
                <TableHead>{t('columns.email')}</TableHead>
                <TableHead>{t('columns.phone')}</TableHead>
                <TableHead>{t('columns.signedUp')}</TableHead>
                <TableHead>{t('columns.lastSignIn')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((customer) => (
                <TableRow key={customer.id}>
                  <TableCell className="font-medium">
                    <Link
                      to="/customers/$id"
                      params={{ id: customer.id }}
                      className="underline-offset-4 hover:underline"
                    >
                      {customer.name ?? '—'}
                    </Link>
                  </TableCell>
                  <TableCell>{customer.email ?? '—'}</TableCell>
                  <TableCell>
                    {customer.phone ?? customer.verifiedPhone ?? '—'}
                  </TableCell>
                  <TableCell>{date(customer.createdAt)}</TableCell>
                  <TableCell>
                    {customer.lastLoginAt
                      ? dateTime(customer.lastLoginAt)
                      : t('never')}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {customers.hasNextPage && (
            <div>
              <Button
                variant="outline"
                disabled={customers.isFetchingNextPage}
                onClick={() => void customers.fetchNextPage()}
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
