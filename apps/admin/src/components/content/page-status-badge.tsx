import { useTranslations } from 'use-intl';
import { Badge } from '#/components/ui/badge';
import type { ContentPageSummary } from '#/server/content.functions';

export function PageStatusBadge({
  page,
}: {
  page: Pick<ContentPageSummary, 'status'>;
}) {
  const t = useTranslations('content.statuses');
  return (
    <Badge variant={page.status === 'published' ? 'default' : 'outline'}>
      {t(page.status)}
    </Badge>
  );
}
