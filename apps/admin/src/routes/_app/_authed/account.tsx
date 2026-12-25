import { type FormEvent, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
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
import {
  type ChangePasswordResult,
  changePassword,
} from '#/server/auth.functions';

/** The signed-in user's own account: open to every role. */
export const Route = createFileRoute('/_app/_authed/account')({
  component: AccountPage,
});

type PasswordError =
  | Extract<ChangePasswordResult, { ok: false }>['error']
  | 'passwordsDiffer'
  | 'samePassword';

/** Same as in the API contract. */
const MIN_PASSWORD = 12;

function AccountPage() {
  const { me } = Route.useRouteContext();
  const t = useTranslations('account.password');
  const change = useServerFn(changePassword);
  const [error, setError] = useState<PasswordError | null>(null);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    const text = (key: string) => String(form.get(key) ?? '');
    setDone(false);
    if (text('new') !== text('repeat')) {
      setError('passwordsDiffer');
      return;
    }
    if (text('new') === text('current')) {
      setError('samePassword');
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await change({
        data: { currentPassword: text('current'), newPassword: text('new') },
      });
      if (result.ok) {
        target.reset();
        setDone(true);
      } else setError(result.error);
    } catch {
      setError('unavailable');
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="max-w-md">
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
          {done && (
            <Alert role="status">
              <AlertDescription>{t('done')}</AlertDescription>
            </Alert>
          )}
          {/* Tells a password manager whose password it is. */}
          <input
            type="email"
            name="email"
            autoComplete="username"
            value={me.email}
            readOnly
            hidden
          />
          <div className="flex flex-col gap-2">
            <Label htmlFor="current-password">{t('current')}</Label>
            <Input
              id="current-password"
              name="current"
              type="password"
              autoComplete="current-password"
              maxLength={200}
              required
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="new-password">{t('new')}</Label>
            <Input
              id="new-password"
              name="new"
              type="password"
              autoComplete="new-password"
              minLength={MIN_PASSWORD}
              maxLength={200}
              aria-describedby="new-password-hint"
              required
            />
            <p id="new-password-hint" className="text-muted-foreground text-sm">
              {t('hint', { min: MIN_PASSWORD })}
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="repeat-password">{t('repeat')}</Label>
            <Input
              id="repeat-password"
              name="repeat"
              type="password"
              autoComplete="new-password"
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
  );
}
