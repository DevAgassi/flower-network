import { Link } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert';

/** `notFoundComponent`: "no access" when `requirePermission` threw, otherwise "page not found". */
export function RouteNotFound({ data }: { data?: unknown }) {
  const t = useTranslations('errors');
  const nav = useTranslations('nav');
  const noAccess =
    typeof data === 'object' &&
    data !== null &&
    'reason' in data &&
    data.reason === 'noAccess';

  return (
    <Alert className="max-w-xl">
      <AlertTitle>
        {noAccess ? t('noAccessTitle') : t('notFoundTitle')}
      </AlertTitle>
      <AlertDescription>
        <p>{noAccess ? t('noAccessDescription') : t('notFoundDescription')}</p>
        <Link to="/" className="underline">
          {nav('home')}
        </Link>
      </AlertDescription>
    </Alert>
  );
}
