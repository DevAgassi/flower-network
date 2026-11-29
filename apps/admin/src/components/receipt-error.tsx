import { useRouter } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import type { ApiError } from '#/server/failure';

/**
 * Failure of a goods receipt call: the check list for a rejected document
 * (400), a reload button when it was posted or cancelled meanwhile (409), the
 * standard message otherwise.
 */
export function ReceiptError({ error }: { error: ApiError | null }) {
  const t = useTranslations('goodsReceipts');
  const errors = useTranslations('errors');
  const common = useTranslations('common');
  const router = useRouter();
  if (!error) return null;
  return (
    <Alert variant="destructive" role="alert" className="max-w-3xl">
      <AlertDescription>
        <p>{error === 'invalid' ? t('errors.rejected') : errors(error)}</p>
        {error === 'documentNotDraft' && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void router.invalidate()}
          >
            {common('reload')}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
