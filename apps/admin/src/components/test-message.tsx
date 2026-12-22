import { type FormEvent, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { sendTestMessage } from '#/server/settings.functions';

type Outcome = 'queued' | 'off' | 'failed';

/** The sending state shared by both blocks; `null` = nothing sent yet. */
function useTestMessage() {
  const send = useServerFn(sendTestMessage);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<Outcome | 'invalid' | null>(null);
  return {
    sending,
    result,
    submit: async (data: { phone?: string }) => {
      setSending(true);
      setResult(null);
      try {
        const answer = await send({ data });
        if (answer.ok) setResult(answer.queued ? 'queued' : 'off');
        else setResult(answer.error === 'invalid' ? 'invalid' : 'failed');
      } catch {
        setResult('failed');
      } finally {
        setSending(false);
      }
    },
  };
}

function ResultAlert({ error, text }: { error: boolean; text: string }) {
  return (
    <Alert
      variant={error ? 'destructive' : 'default'}
      role={error ? 'alert' : 'status'}
    >
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  );
}

/** Sends the test email to the signed-in owner. */
export function TestEmail({ email }: { email: string }) {
  const t = useTranslations('settings.testEmail');
  const { sending, result, submit } = useTestMessage();
  // The address is the API's own, so `invalid` cannot be the owner's mistake.
  const outcome = result === 'invalid' ? 'failed' : result;
  return (
    <section className="flex max-w-xl flex-col gap-2">
      <h2 className="text-lg font-semibold">{t('title')}</h2>
      <p className="text-muted-foreground">{t('description', { email })}</p>
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={sending}
          onClick={() => void submit({})}
        >
          {sending ? t('sending') : t('button')}
        </Button>
      </div>
      {outcome && (
        <ResultAlert error={outcome === 'failed'} text={t(outcome)} />
      )}
    </section>
  );
}

/** Sends the test SMS or Viber message to a typed number. */
export function TestPhoneMessage() {
  const t = useTranslations('settings.testPhone');
  const { sending, result, submit } = useTestMessage();
  const [phone, setPhone] = useState('');
  return (
    <section className="flex max-w-xl flex-col gap-2">
      <h2 className="text-lg font-semibold">{t('title')}</h2>
      <p className="text-muted-foreground">{t('description')}</p>
      <form
        className="flex flex-col gap-2"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void submit({ phone });
        }}
      >
        <Label htmlFor="test-phone">{t('phone')}</Label>
        <Input
          id="test-phone"
          type="tel"
          autoComplete="off"
          required
          maxLength={32}
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
        />
        <div>
          <Button type="submit" variant="outline" disabled={sending}>
            {sending ? t('sending') : t('button')}
          </Button>
        </div>
      </form>
      {result && (
        <ResultAlert
          error={result === 'failed' || result === 'invalid'}
          text={t(result)}
        />
      )}
    </section>
  );
}
