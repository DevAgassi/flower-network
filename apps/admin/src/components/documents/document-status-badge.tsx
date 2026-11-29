import { useTranslations } from 'use-intl';
import { Badge } from '#/components/ui/badge';

/**
 * Statuses of stock documents: goods receipts and counts use draft, posted,
 * cancelled; transfers add shipped, received (awaiting review) and closed. A
 * new status gets a variant here and a label in `documents.statuses`.
 */
export type DocumentStatus =
  'draft' | 'posted' | 'cancelled' | 'shipped' | 'received' | 'closed';

const VARIANTS = {
  draft: 'outline',
  shipped: 'default',
  received: 'default',
  posted: 'secondary',
  closed: 'secondary',
  cancelled: 'destructive',
} as const satisfies Record<
  DocumentStatus,
  'default' | 'outline' | 'secondary' | 'destructive'
>;

export function DocumentStatusBadge({ status }: { status: DocumentStatus }) {
  const t = useTranslations('documents.statuses');
  return <Badge variant={VARIANTS[status]}>{t(status)}</Badge>;
}
