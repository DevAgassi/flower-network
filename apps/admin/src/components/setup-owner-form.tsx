import { type FormEvent, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { type CreateOwnerResult, createOwner } from '#/server/setup.functions';

type OwnerError =
  Extract<CreateOwnerResult, { ok: false }>['error'] | 'passwordsDiffer';

/** Same as in the API contract. */
const MIN_PASSWORD = 12;

/** Step 1 of the first-run setup: the one-time code and the owner's account. */
export function SetupOwnerForm({ onDone }: { onDone: () => Promise<void> }) {
  const t = useTranslations('setup.owner');
  const create = useServerFn(createOwner);
  const [error, setError] = useState<OwnerError | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? '');
    // There is no "forgot password" for the only owner: a typo would lock them out.
    if (text('password') !== text('repeat')) {
      setError('passwordsDiffer');
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await create({
        data: {
          code: text('code').trim(),
          name: text('name').trim(),
          email: text('email').trim(),
          password: text('password'),
        },
      });
      if (result.ok) await onDone();
      else setError(result.error);
    } catch {
      setError('unavailable');
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{t(`errors.${error}`)}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="setup-code">{t('code')}</Label>
        <Input
          id="setup-code"
          name="code"
          autoComplete="off"
          spellCheck={false}
          maxLength={100}
          aria-describedby="setup-code-hint"
          required
          autoFocus
        />
        <p id="setup-code-hint" className="text-muted-foreground text-sm">
          {t('codeHint')}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="setup-name">{t('name')}</Label>
        <Input
          id="setup-name"
          name="name"
          autoComplete="name"
          maxLength={200}
          required
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="setup-email">{t('email')}</Label>
        <Input
          id="setup-email"
          name="email"
          type="email"
          autoComplete="username"
          maxLength={254}
          required
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="setup-password">{t('password')}</Label>
        <Input
          id="setup-password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={MIN_PASSWORD}
          maxLength={200}
          aria-describedby="setup-password-hint"
          required
        />
        <p id="setup-password-hint" className="text-muted-foreground text-sm">
          {t('passwordHint', { min: MIN_PASSWORD })}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="setup-repeat">{t('repeat')}</Label>
        <Input
          id="setup-repeat"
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
  );
}
