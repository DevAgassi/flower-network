import { type FormEvent, useState } from 'react';
import { createFileRoute, redirect, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { LanguageSwitcher } from '#/components/language-switcher';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { type LoginResult, login } from '#/server/auth.functions';
import { sessionQuery } from '#/session';

export const Route = createFileRoute('/_app/login')({
  // Always fresh: a server function redirects here on 401 while the cached
  // session still says "signed in", and a stale answer would bounce back to "/".
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.fetchQuery({
      ...sessionQuery,
      staleTime: 0,
    });
    if (session.me) throw redirect({ to: '/' });
    if (session.setup) throw redirect({ to: '/setup' });
  },
  component: LoginPage,
});

function LoginPage() {
  const t = useTranslations('login');
  const router = useRouter();
  const queryClient = useQueryClient();
  const signIn = useServerFn(login);
  const [error, setError] = useState<
    Extract<LoginResult, { ok: false }>['error'] | null
  >(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      const result = await signIn({
        data: {
          email: String(form.get('email') ?? '').trim(),
          password: String(form.get('password') ?? ''),
        },
      });
      if (result.ok) {
        await queryClient.invalidateQueries({ queryKey: ['session'] });
        await router.invalidate();
        await router.navigate({ to: '/' });
        return;
      }
      setError(result.error);
    } catch {
      setError('unavailable');
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="bg-muted/40 flex min-h-screen items-center justify-center p-4">
      <div className="flex w-full max-w-sm flex-col gap-4">
        <div className="flex justify-end">
          <LanguageSwitcher />
        </div>
        <Card>
          <CardHeader>
            <CardTitle>{t('title')}</CardTitle>
            <CardDescription>{t('description')}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onSubmit} className="flex flex-col gap-4">
              {error && (
                <Alert variant="destructive" role="alert">
                  <AlertDescription>{t(`errors.${error}`)}</AlertDescription>
                </Alert>
              )}
              <div className="flex flex-col gap-2">
                <Label htmlFor="email">{t('email')}</Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  maxLength={254}
                  required
                  autoFocus
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="password">{t('password')}</Label>
                <Input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  maxLength={200}
                  required
                />
              </div>
              <Button type="submit" disabled={pending}>
                {pending ? t('submitting') : t('submit')}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
