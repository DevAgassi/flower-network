import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, createFileRoute } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { DocEditor } from '#/components/doc-editor';
import { RouteNotFound } from '#/components/route-not-found';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { docsIndexQuery } from '#/docs/query';
import { getDocDraft } from '#/server/docs.functions';

// The editor of one document, e.g. /docs/edit/modules/inventory/guides/stock.
// Without the permission, or with editing switched off, it is "page not found".
//
// No loader on purpose: `router.invalidate()` (switching the language) runs
// loaders again, and one that fails replaces the page together with the typed text.
export const Route = createFileRoute('/_app/_authed/docs/edit/$')({
  component: EditDocPage,
});

function EditDocPage() {
  const { _splat: path = '' } = Route.useParams();
  const { me } = Route.useRouteContext();
  const t = useTranslations('docs');
  const common = useTranslations('common');
  const load = useServerFn(getDocDraft);
  const draft = useQuery({
    queryKey: ['docs', 'draft', me.id, path],
    queryFn: () => load({ data: { path } }),
    enabled: path !== '',
    // Every visit starts from the text of the base branch at that moment, and
    // nothing reloads it while the page is open.
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
  const index = useQuery(docsIndexQuery(me));
  const readable = useMemo(
    () => new Set(index.data?.map((item) => item.path)),
    [index.data],
  );

  const result = draft.data;
  if (path === '' || (result && !result.ok && result.error === 'notFound')) {
    return <RouteNotFound />;
  }
  if ((result && !result.ok) || (!result && draft.isError)) {
    return (
      <Alert variant="destructive" role="alert" className="max-w-xl">
        <AlertDescription>
          <p>{t('edit.loadFailed')}</p>
          <Button
            variant="outline"
            size="sm"
            disabled={draft.isFetching}
            onClick={() => void draft.refetch()}
          >
            {common('retry')}
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  if (!result) return <p role="status">{t('edit.loading')}</p>;

  const { title } = result.draft;
  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <nav
        aria-label={t('breadcrumb')}
        className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm"
      >
        <Link to="/docs" className="underline-offset-4 hover:underline">
          {t('title')}
        </Link>
        <span aria-hidden>/</span>
        <Link
          to="/docs/$"
          params={{ _splat: path }}
          className="underline-offset-4 hover:underline"
        >
          {title}
        </Link>
      </nav>
      <h1 className="text-2xl font-semibold">{t('edit.title', { title })}</h1>
      <DocEditor key={path} initial={result.draft} readable={readable} />
    </div>
  );
}
