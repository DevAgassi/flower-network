import { useState } from 'react';
import { createFileRoute, redirect, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { LanguageSwitcher } from '#/components/language-switcher';
import { RouteError } from '#/components/route-error';
import { SettingsForm } from '#/components/settings-form';
import { SetupOwnerForm } from '#/components/setup-owner-form';
import { Button } from '#/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card';
import { logout } from '#/server/auth.functions';
import type { ApiError } from '#/server/failure';
import {
  getSettings,
  type NetworkSettings,
  updateSettings,
} from '#/server/settings.functions';
import { sessionQuery } from '#/session';

const SEED_COMMAND = 'pnpm db:seed --profile tiny';

// First-run setup (PLT-18): step 1 creates the owner, step 2 confirms the
// network settings. With nothing left to do the page leads into the admin.
export const Route = createFileRoute('/_app/setup')({
  // Always fresh, like /login: other pages redirect here and back.
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.fetchQuery({
      ...sessionQuery,
      staleTime: 0,
    });
    if (!session.setup) throw redirect({ to: session.me ? '/' : '/login' });
    return { session };
  },
  loader: async ({ context }) =>
    context.session.setup === 'settings' ? await getSettings() : null,
  errorComponent: RouteError,
  component: SetupPage,
});

function SetupPage() {
  const settings = Route.useLoaderData();
  const t = useTranslations('setup');
  const nav = useTranslations('nav');
  const router = useRouter();
  const queryClient = useQueryClient();
  const signOut = useServerFn(logout);

  /** Loads this page again: the next step, or the way out when all is done. */
  async function next() {
    await queryClient.invalidateQueries({ queryKey: ['session'] });
    await router.invalidate();
  }

  const step = settings ? 'settings' : 'owner';
  return (
    <main className="bg-muted/40 flex min-h-screen justify-center p-4">
      <div className="flex w-full max-w-xl flex-col gap-4">
        <div className="flex justify-end gap-2">
          <LanguageSwitcher />
          {settings && (
            <Button
              variant="ghost"
              onClick={async () => {
                await signOut();
                await next();
              }}
            >
              {nav('signOut')}
            </Button>
          )}
        </div>
        <Card>
          <CardHeader>
            <p className="text-muted-foreground text-sm">
              {t('progress', { step: settings ? 2 : 1, total: 2 })}
            </p>
            <CardTitle>{t(`${step}.title`)}</CardTitle>
            <CardDescription>{t(`${step}.description`)}</CardDescription>
          </CardHeader>
          <CardContent>
            {settings ? (
              <SettingsStep settings={settings} onDone={next} />
            ) : (
              <SetupOwnerForm onDone={next} />
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

function SettingsStep({
  settings,
  onDone,
}: {
  settings: NetworkSettings;
  onDone: () => Promise<void>;
}) {
  const { session } = Route.useRouteContext();
  const t = useTranslations('setup');
  const update = useServerFn(updateSettings);
  const [error, setError] = useState<ApiError | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);

  return (
    <div className="flex flex-col gap-6">
      {failed && (
        <p role="alert" className="text-destructive text-sm">
          {t('owner.errors.unavailable')}
        </p>
      )}
      <SettingsForm
        settings={settings}
        locales={session.i18n.locales}
        currencyLocked={settings.currencyLocked || error === 'currencyLocked'}
        error={error}
        pending={pending}
        confirmLabel={t('settings.submit')}
        onSubmit={async (changes) => {
          setPending(true);
          setError(null);
          setFailed(false);
          try {
            const result = await update({ data: changes });
            if (result.ok) await onDone();
            else setError(result.error);
          } catch {
            setFailed(true);
          } finally {
            setPending(false);
          }
        }}
      />
      {session.demoData && (
        <section className="flex flex-col gap-2 border-t pt-4 text-sm">
          <h2 className="font-semibold">{t('demo.title')}</h2>
          <p className="text-muted-foreground">{t('demo.description')}</p>
          <code className="bg-muted rounded p-2">{SEED_COMMAND}</code>
        </section>
      )}
    </div>
  );
}
