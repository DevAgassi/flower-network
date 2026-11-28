import { useRouter } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';

/** `errorComponent` inside the signed-in layout (the i18n provider is available). */
export function RouteError() {
  const t = useTranslations('errors');
  const common = useTranslations('common');
  const router = useRouter();

  return (
    <Alert variant="destructive" className="max-w-xl">
      <AlertTitle>{t('genericTitle')}</AlertTitle>
      <AlertDescription>
        <p>{t('genericDescription')}</p>
        <Button variant="outline" size="sm" onClick={() => router.invalidate()}>
          {common('retry')}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
