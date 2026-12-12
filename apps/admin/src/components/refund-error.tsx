import { Link } from '@tanstack/react-router';
import { useFormatMoney } from '@flower/i18n/react';
import { useTranslations } from 'use-intl';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { useCurrency } from '#/documents/currency';
import type { Failure } from '#/server/failure';

/**
 * The failure of the last refund call, above the form; nothing when there is
 * none. A limit refusal shows what is left to refund, an unknown provider
 * outcome links to the pending refund.
 */
export function RefundError({ failure }: { failure: Failure | null }) {
  const errors = useTranslations('errors');
  const t = useTranslations('refunds.error');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  if (!failure) return null;
  return (
    <Alert variant="destructive" role="alert">
      <AlertDescription>
        <p>{errors(failure.error)}</p>
        {failure.error === 'refundLimitExceeded' &&
          failure.refundable !== undefined && (
            <p>
              {t('refundable', {
                amount: formatMoney(failure.refundable, currency),
              })}
            </p>
          )}
        {failure.error === 'refundOutcomeUnknown' && failure.refundId && (
          <p>
            <Link
              to="/refunds/$id"
              params={{ id: failure.refundId }}
              className="underline underline-offset-4"
            >
              {t('openPending')}
            </Link>
          </p>
        )}
      </AlertDescription>
    </Alert>
  );
}
