import { useMemo } from 'react';
import { Link, createFileRoute, notFound } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { DocMarkdown } from '#/components/markdown';
import { Badge } from '#/components/ui/badge';
import { Button } from '#/components/ui/button';
import { useDocLabels } from '#/docs/labels';
import { docsIndexQuery } from '#/docs/query';
import { getDoc } from '#/server/docs.functions';

// One document, e.g. /docs/modules/inventory/guides/stock. A document the
// role may not read is "page not found", exactly like a missing one.
export const Route = createFileRoute('/_app/_authed/docs/$')({
  loader: async ({ params, context }) => {
    const path = params._splat;
    if (!path) throw notFound();
    const [doc, index] = await Promise.all([
      getDoc({ data: { path } }),
      context.queryClient.ensureQueryData(docsIndexQuery(context.me)),
    ]);
    if (!doc) throw notFound();
    return { doc, readable: index.map((item) => item.path) };
  },
  component: DocPage,
});

function DocPage() {
  const { doc, readable } = Route.useLoaderData();
  const t = useTranslations('docs');
  const common = useTranslations('common');
  const labels = useDocLabels();
  const readableSet = useMemo(() => new Set(readable), [readable]);

  return (
    <article className="flex max-w-4xl flex-col gap-4">
      <nav
        aria-label={t('breadcrumb')}
        className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm"
      >
        <Link to="/docs" className="underline-offset-4 hover:underline">
          {t('title')}
        </Link>
        <span aria-hidden>/</span>
        <span>{labels.module(doc.module)}</span>
        <Badge variant="outline">{labels.kind(doc.kind)}</Badge>
        {doc.canEdit && (
          <Button asChild variant="outline" size="sm" className="ml-auto">
            <Link to="/docs/edit/$" params={{ _splat: doc.path }}>
              {common('edit')}
            </Link>
          </Button>
        )}
      </nav>
      <DocMarkdown body={doc.body} path={doc.path} readable={readableSet} />
    </article>
  );
}
