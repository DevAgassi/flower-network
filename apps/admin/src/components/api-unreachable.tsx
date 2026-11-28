import { useRouter } from '@tanstack/react-router';
import { createTranslator } from 'use-intl/core';
import en from '../../messages/en.json';
import { Button } from '#/components/ui/button';

/**
 * `errorComponent` of the `_app` layout: the session could not be loaded, so
 * there is no locale and no i18n provider. It uses the bundled English
 * messages; every other screen is localized.
 */
export function ApiUnreachable() {
  const router = useRouter();
  const errors = createTranslator({
    locale: 'en',
    messages: en,
    namespace: 'errors',
  });
  const common = createTranslator({
    locale: 'en',
    messages: en,
    namespace: 'common',
  });

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">
        {errors('apiUnreachableTitle')}
      </h1>
      <p className="text-muted-foreground">
        {errors('apiUnreachableDescription')}
      </p>
      <div>
        <Button onClick={() => router.invalidate()}>{common('retry')}</Button>
      </div>
    </main>
  );
}
