import { useState } from 'react';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { RouteNotFound } from '#/components/route-not-found';
import { SettingsForm } from '#/components/settings-form';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { requirePermission } from '#/lib/require-permission';
import type { ApiError } from '#/server/failure';
import {
  getSettings,
  sendTestEmail,
  updateSettings,
} from '#/server/settings.functions';

// Owner only (settings:manage); without it the "no access" page replaces the content at the same URL.
export const Route = createFileRoute('/_app/_authed/settings')({
  beforeLoad: ({ context }) => requirePermission(context, 'settings:manage'),
  loader: () => getSettings(),
  notFoundComponent: RouteNotFound,
  component: SettingsPage,
});

function SettingsPage() {
  const settings = Route.useLoaderData();
  const { session, me } = Route.useRouteContext();
  const t = useTranslations('settings');
  const router = useRouter();
  const queryClient = useQueryClient();
  const update = useServerFn(updateSettings);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const sendTest = useServerFn(sendTestEmail);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<
    'queued' | 'off' | 'failed' | null
  >(null);
  // A 409 means money appeared since the page was loaded.
  const [lockedByConflict, setLockedByConflict] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      {/* key: saved or reloaded settings start the form from the server's values */}
      <SettingsForm
        key={`${settings.currency}:${settings.country}:${settings.timeZone}:${settings.defaultLocale}:${settings.cashRoundingStep}:${settings.configuredAt}`}
        settings={settings}
        locales={session.i18n.locales}
        currencyLocked={settings.currencyLocked || lockedByConflict}
        error={error}
        pending={pending}
        onSubmit={async (changes) => {
          setPending(true);
          setSaved(false);
          setError(null);
          try {
            const result = await update({ data: changes });
            if (result.ok) {
              setLockedByConflict(false);
              setSaved(true);
              // The session state carries the currency and time zone of every screen.
              await queryClient.invalidateQueries({ queryKey: ['session'] });
              await router.invalidate();
            } else {
              if (result.error === 'currencyLocked') setLockedByConflict(true);
              setError(result.error);
            }
          } finally {
            setPending(false);
          }
        }}
      />
      <section className="flex max-w-xl flex-col gap-2">
        <h2 className="text-lg font-semibold">{t('testEmail.title')}</h2>
        <p className="text-muted-foreground">
          {t('testEmail.description', { email: me.email })}
        </p>
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={testing}
            onClick={async () => {
              setTesting(true);
              setTestResult(null);
              try {
                const result = await sendTest();
                if (!result.ok) setTestResult('failed');
                else setTestResult(result.queued ? 'queued' : 'off');
              } catch {
                setTestResult('failed');
              } finally {
                setTesting(false);
              }
            }}
          >
            {testing ? t('testEmail.sending') : t('testEmail.button')}
          </Button>
        </div>
        {testResult && (
          <Alert
            variant={testResult === 'failed' ? 'destructive' : 'default'}
            role={testResult === 'failed' ? 'alert' : 'status'}
          >
            <AlertDescription>{t(`testEmail.${testResult}`)}</AlertDescription>
          </Alert>
        )}
      </section>
      {saved && !error && (
        <Alert className="max-w-xl" role="status">
          <AlertDescription>{t('saved')}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
