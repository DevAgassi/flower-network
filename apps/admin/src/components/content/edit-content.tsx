import { Link } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { RouteNotFound } from '#/components/route-not-found';
import { Button } from '#/components/ui/button';
import type { ContentKind } from '#/content/blocks';
import { LIST_ROUTE } from '#/content/kinds';
import {
  type ContentLanguages,
  getContentPage,
} from '#/server/content.functions';
import type { ContentTopic } from '#/server/content-topics.functions';
import type { CategoryTree } from '#/server/taxonomies.functions';
import { PageEditor } from './page-editor';

/** The editor of one page or article, with what it needs loaded. */
export function EditContent({
  id,
  kind,
  languages,
  trees,
  topics = [],
}: {
  id: string;
  kind: ContentKind;
  languages: ContentLanguages;
  trees: readonly CategoryTree[];
  /** Rubrics and tags of articles. */
  topics?: readonly ContentTopic[];
}) {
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

  if (page.data === null || (page.data && page.data.kind !== kind)) {
    return <RouteNotFound />;
  }
  return (
    <div className="flex flex-col gap-4">
      <Button asChild variant="link" className="self-start px-0">
        <Link to={LIST_ROUTE[kind]}>{common('back')}</Link>
      </Button>
      {page.data ? (
        <PageEditor
          // Loading the page again starts the editor from it.
          key={`${id}:${page.dataUpdatedAt}`}
          initial={page.data}
          languages={languages}
          trees={trees}
          topics={topics}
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
