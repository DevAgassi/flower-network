import { Link, createFileRoute } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { ContentList } from '#/components/content/content-list';
import { Button } from '#/components/ui/button';

export const Route = createFileRoute('/_app/_authed/pages/')({
  component: PageList,
});

function PageList() {
  const t = useTranslations('content.list.page');
  return (
    <ContentList
      kind="page"
      actions={
        <Button asChild>
          <Link to="/pages/new">{t('add')}</Link>
        </Button>
      }
    />
  );
}
