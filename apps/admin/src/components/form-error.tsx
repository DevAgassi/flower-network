import { useTranslations } from 'use-intl';
import { Alert, AlertDescription } from '#/components/ui/alert';
import type { ApiError } from '#/server/failure';

/** The failure of the last save, as a message above the form; nothing when there is none. */
export function FormError({ error }: { error: ApiError | null }) {
  const errors = useTranslations('errors');
  if (!error) return null;
  return (
    <Alert variant="destructive" role="alert">
      <AlertDescription>{errors(error)}</AlertDescription>
    </Alert>
  );
}
