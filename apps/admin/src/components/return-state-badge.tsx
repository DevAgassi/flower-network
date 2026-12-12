import { useTranslations } from 'use-intl';
import { Badge } from '#/components/ui/badge';
import type { ReturnAuthorizationState } from '#/server/returns.functions';

const VARIANTS = {
  authorized: 'outline',
  received: 'secondary',
  cancelled: 'destructive',
} as const satisfies Record<
  ReturnAuthorizationState,
  'default' | 'outline' | 'secondary' | 'destructive'
>;

export function ReturnStateBadge({
  state,
}: {
  state: ReturnAuthorizationState;
}) {
  const t = useTranslations('returns.states');
  return <Badge variant={VARIANTS[state]}>{t(state)}</Badge>;
}
