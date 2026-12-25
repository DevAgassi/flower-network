import { Link, createFileRoute } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { ContentList } from '#/components/content/content-list';
import { Button } from '#/components/ui/button';

export const Route = createFileRoute('/_app/_authed/news/')({
  component: NewsList,
});

function NewsList() {
  const t = useTranslations('content.list.news');
  return (
    <ContentList
      kind="news"
      actions={
        <Button asChild>
          <Link to="/news/new">{t('add')}</Link>
        </Button>
      }
    />
  );
}
