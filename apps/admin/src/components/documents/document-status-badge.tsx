import { useTranslations } from 'use-intl';
import { Badge } from '#/components/ui/badge';

/**
 * Statuses of stock documents. Goods receipts use the first three; ADM-06/07
 * add theirs (shipped, received, closed, ...) here, in `VARIANTS` and in
 * `documents.statuses` of the catalogs.
 */
export type DocumentStatus = 'draft' | 'posted' | 'cancelled';

const VARIANTS = {
  draft: 'outline',
  posted: 'secondary',
  cancelled: 'destructive',
} as const satisfies Record<
  DocumentStatus,
  'outline' | 'secondary' | 'destructive'
>;

export function DocumentStatusBadge({ status }: { status: DocumentStatus }) {
  const t = useTranslations('documents.statuses');
  return <Badge variant={VARIANTS[status]}>{t(status)}</Badge>;
}
