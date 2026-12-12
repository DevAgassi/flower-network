import { useTranslations } from 'use-intl';
import { Badge } from '#/components/ui/badge';
import type { RefundState } from '#/server/refunds.functions';

const VARIANTS = {
  pending: 'outline',
  completed: 'secondary',
  failed: 'destructive',
} as const satisfies Record<
  RefundState,
  'default' | 'outline' | 'secondary' | 'destructive'
>;

export function RefundStateBadge({ state }: { state: RefundState }) {
  const t = useTranslations('refunds.states');
  return <Badge variant={VARIANTS[state]}>{t(state)}</Badge>;
}
