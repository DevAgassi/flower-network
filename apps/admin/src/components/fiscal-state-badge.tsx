import { useTranslations } from 'use-intl';
import { Badge } from '#/components/ui/badge';
import { STATE_VARIANTS } from '#/fiscal/filters';
import type { FiscalDocumentState } from '#/server/fiscal.functions';

export function FiscalStateBadge({ state }: { state: FiscalDocumentState }) {
  const t = useTranslations('fiscal.states');
  return <Badge variant={STATE_VARIANTS[state]}>{t(state)}</Badge>;
}
