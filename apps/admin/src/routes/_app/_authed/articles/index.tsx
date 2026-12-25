import { Link, createFileRoute } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { ContentList } from '#/components/content/content-list';
import { Button } from '#/components/ui/button';
import { listContentTopics } from '#/server/content-topics.functions';

export const Route = createFileRoute('/_app/_authed/articles/')({
  component: ArticleList,
});

function ArticleList() {
  const t = useTranslations('content.list.article');
  const list = useServerFn(listContentTopics);
  const topics = useQuery({
    queryKey: ['content', 'topics'],
    queryFn: () => list(),
  });
  return (
    <ContentList
      kind="article"
      actions={
        <>
          <Button asChild variant="outline">
            <Link to="/articles/topics">{t('topics')}</Link>
          </Button>
          <Button asChild>
            <Link to="/articles/new">{t('add')}</Link>
          </Button>
        </>
      }
      column={{
        title: t('rubric'),
        cell: ({ rubricId }) =>
          topics.data?.find(({ id }) => id === rubricId)?.name ?? '—',
      }}
    />
  );
}
