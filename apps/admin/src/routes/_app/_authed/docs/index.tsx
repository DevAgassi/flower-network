import type { FormEvent } from 'react';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { z } from 'zod';
import { Badge } from '#/components/ui/badge';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { useDocLabels } from '#/docs/labels';
import { type DocSummary, groupDocs } from '#/docs/library';
import { docsIndexQuery } from '#/docs/query';
import { searchDocs } from '#/server/docs.functions';

const searchSchema = z.object({
  q: z.string().trim().min(1).max(100).optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/docs/')({
  validateSearch: searchSchema,
  component: DocsIndex,
});

function DocsIndex() {
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('docs');
  const common = useTranslations('common');
  const labels = useDocLabels();
  const find = useServerFn(searchDocs);

  const index = useQuery(docsIndexQuery(me));
  const query = search.q;
  const hits = useQuery({
    queryKey: ['docs', 'search', me.id, me.role, query],
    queryFn: () => find({ data: { q: query ?? '' } }),
    enabled: query !== undefined,
  });
  const result = query === undefined ? index : hits;

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get('q');
    void navigate({
      search: { q: (typeof value === 'string' && value.trim()) || undefined },
    });
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      {/* Remounted when the URL query changes, so the input follows it. */}
      <form
        key={`search:${query ?? ''}`}
        onSubmit={onSearch}
        className="w-full max-w-md"
        role="search"
      >
        <Input
          type="search"
          name="q"
          defaultValue={query ?? ''}
          maxLength={100}
          placeholder={t('search')}
          aria-label={t('search')}
        />
      </form>
      {result.isPending ? null : result.isError ? (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void result.refetch()}>
            {common('retry')}
          </Button>
        </div>
      ) : query !== undefined ? (
        <section aria-label={t('results')} className="flex flex-col gap-4">
          {hits.data && hits.data.length > 0 ? (
            <ul className="flex flex-col gap-4">
              {hits.data.map((hit) => (
                <li key={hit.path} className="flex flex-col gap-1">
                  <DocLink doc={hit} />
                  <span className="text-muted-foreground text-xs">
                    {labels.module(hit.module)}
                  </span>
                  <p className="text-muted-foreground text-sm">{hit.snippet}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">{t('noResults', { query })}</p>
          )}
          <div>
            <Button variant="outline" asChild>
              <Link to="/docs">{t('allDocuments')}</Link>
            </Button>
          </div>
        </section>
      ) : index.data && index.data.length > 0 ? (
        groupDocs(index.data).map((group) => (
          <section
            key={group.module}
            aria-labelledby={`docs-${group.module}`}
            className="flex flex-col gap-2"
          >
            <h2 id={`docs-${group.module}`} className="text-lg font-medium">
              {labels.module(group.module)}
            </h2>
            <ul className="flex flex-col gap-1">
              {group.docs.map((doc) => (
                <li key={doc.path}>
                  <DocLink doc={doc} />
                </li>
              ))}
            </ul>
          </section>
        ))
      ) : (
        <p className="text-muted-foreground">{t('empty')}</p>
      )}
    </div>
  );
}

function DocLink({ doc }: { doc: DocSummary }) {
  const labels = useDocLabels();
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Link
        to="/docs/$"
        params={{ _splat: doc.path }}
        className="font-medium underline-offset-4 hover:underline"
      >
        {doc.title}
      </Link>
      <Badge variant="outline">{labels.kind(doc.kind)}</Badge>
    </span>
  );
}
