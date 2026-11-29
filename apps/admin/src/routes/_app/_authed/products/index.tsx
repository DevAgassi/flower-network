import type { FormEvent } from 'react';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { Badge } from '#/components/ui/badge';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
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
import { z } from 'zod';
import { listCategoryTrees } from '#/server/taxonomies.functions';
import type { ProductMedia } from '#/server/product-media.functions';
import { listProducts } from '#/server/products.functions';

const searchSchema = z.object({
  q: z.string().trim().min(1).max(100).optional().catch(undefined),
  status: z.enum(['draft', 'active']).optional().catch(undefined),
  taxonId: z.uuid().optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/products/')({
  validateSearch: searchSchema,
  loader: () => listCategoryTrees(),
  component: ProductList,
});

/** First photo as a small square; an empty square when the product has none. */
function ProductThumbnail({ photo }: { photo: ProductMedia | undefined }) {
  if (!photo) {
    return <div aria-hidden className="bg-muted size-10 rounded-md" />;
  }
  return (
    <img
      src={photo.url}
      alt={photo.alt ?? ''}
      width={40}
      height={40}
      loading="lazy"
      className="bg-muted size-10 rounded-md object-cover"
    />
  );
}

/** Select values cannot be empty: this stands for "no filter". */
const ANY = '__any__';

function ProductList() {
  const trees = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('products');
  const common = useTranslations('common');
  const statuses = useTranslations('products.statuses');
  const list = useServerFn(listProducts);

  const products = useInfiniteQuery({
    queryKey: ['products', search],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({ data: { ...search, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = products.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = Boolean(search.q || search.status || search.taxonId);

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
        <Button asChild>
          <Link to="/products/new">{t('add')}</Link>
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {/* Remounted when the URL query changes (back/forward, Clear), so the input follows it. */}
        <form
          key={search.q ?? ''}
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
        <Select
          value={search.status ?? ANY}
          onValueChange={(value) =>
            setSearch({
              status: value === ANY ? undefined : (value as 'draft' | 'active'),
            })
          }
        >
          <SelectTrigger aria-label={t('filters.status')} className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('filters.anyStatus')}</SelectItem>
            <SelectItem value="draft">{statuses('draft')}</SelectItem>
            <SelectItem value="active">{statuses('active')}</SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={search.taxonId ?? ANY}
          onValueChange={(value) =>
            setSearch({ taxonId: value === ANY ? undefined : value })
          }
        >
          <SelectTrigger aria-label={t('filters.category')} className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('filters.anyCategory')}</SelectItem>
            {trees
              .filter((tree) => tree.taxons.length > 0)
              .map(({ taxonomy, taxons }) => (
                <SelectGroup key={taxonomy.id}>
                  <SelectLabel>{taxonomy.name}</SelectLabel>
                  {taxons.map((taxon) => (
                    <SelectItem key={taxon.id} value={taxon.id}>
                      {' '.repeat(taxon.depth - 1)}
                      {taxon.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
          </SelectContent>
        </Select>
        {filtered && (
          <Button
            variant="ghost"
            onClick={() => {
              void navigate({ search: {} });
            }}
          >
            {t('filters.clear')}
          </Button>
        )}
      </div>
      {products.isPending ? null : products.isError ? (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void products.refetch()}>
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
                <TableHead className="w-16">
                  <span className="sr-only">{t('columns.photo')}</span>
                </TableHead>
                <TableHead>{t('columns.name')}</TableHead>
                <TableHead>{t('columns.sku')}</TableHead>
                <TableHead>{t('columns.status')}</TableHead>
                <TableHead>{t('columns.variants')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((product) => (
                <TableRow key={product.id}>
                  <TableCell>
                    <ProductThumbnail photo={product.media[0]} />
                  </TableCell>
                  <TableCell className="font-medium">
                    <Link
                      to="/products/$id"
                      params={{ id: product.id }}
                      className="underline-offset-4 hover:underline"
                    >
                      {product.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {product.variants.find((variant) => variant.isMaster)?.sku}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        product.status === 'active' ? 'secondary' : 'outline'
                      }
                    >
                      {statuses(product.status)}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {t('variantsCount', { count: product.variants.length })}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {products.hasNextPage && (
            <div>
              <Button
                variant="outline"
                disabled={products.isFetchingNextPage}
                onClick={() => void products.fetchNextPage()}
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
