import { Link, createFileRoute } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { PageEditor } from '#/components/content/page-editor';
import { RouteNotFound } from '#/components/route-not-found';
import { Button } from '#/components/ui/button';
import {
  getContentLanguages,
  getContentPage,
} from '#/server/content.functions';
import { listCategoryTrees } from '#/server/taxonomies.functions';

export const Route = createFileRoute('/_app/_authed/pages/$id')({
  loader: async () => {
    const [languages, trees] = await Promise.all([
      getContentLanguages(),
      listCategoryTrees(),
    ]);
    return { languages, trees };
  },
  component: EditPage,
});

function EditPage() {
  const { id } = Route.useParams();
  const { languages, trees } = Route.useLoaderData();
  const t = useTranslations('content.editor');
  const common = useTranslations('common');
  const get = useServerFn(getContentPage);
  // Asked once per visit: a draft that refreshed by itself would take the
  // unsaved text away. That is also why the loader does not have it.
  const page = useQuery({
    queryKey: ['content', 'page', id],
    queryFn: () => get({ data: { id } }),
    gcTime: 0,
    staleTime: Infinity,
  });

  if (page.data === null) return <RouteNotFound />;
  return (
    <div className="flex flex-col gap-4">
      <Button asChild variant="link" className="self-start px-0">
        <Link to="/pages">{common('back')}</Link>
      </Button>
      {page.data ? (
        <PageEditor
          // Loading the page again starts the editor from it.
          key={`${id}:${page.dataUpdatedAt}`}
          initial={page.data}
          languages={languages}
          trees={trees}
          onReload={() => page.refetch({ throwOnError: true })}
        />
      ) : (
        page.isError && (
          <div className="flex items-center gap-2">
            <p className="text-destructive">{t('loadFailed')}</p>
            <Button variant="outline" onClick={() => void page.refetch()}>
              {common('retry')}
            </Button>
          </div>
        )
      )}
    </div>
  );
}
