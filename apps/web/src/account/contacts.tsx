import { Link } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { buttonClass } from '#/components/button-class';
import { TextField } from '#/components/form-field';
import {
  type CustomerView,
  requestLink,
  type SignInMethod,
} from './account.functions';
import type { AuthErrorCode } from './account-logic';
import { ConfirmAsk } from './confirm-ask';
import { type ContactAccess, removeContact } from './contacts.functions';
import type { ContactErrorCode } from './contacts-logic';
import { useCaptcha } from './use-captcha';

/**
 * The email and the phone that sign in to the account (IAM-09): add the
 * missing one with a link, remove one of two. A session that is too old for a
 * change gets a way to sign in again instead of the buttons.
 */
export function Contacts({
  customer,
  access,
  options,
  locale,
  onChanged,
  onSignedOut,
}: {
  customer: CustomerView;
  access: ContactAccess;
  options: { methods: SignInMethod[]; siteKey: string | null };
  locale: string;
  onChanged: () => Promise<void>;
  onSignedOut: () => Promise<void>;
}) {
  const t = useTranslations('account.contacts');
  const [adding, setAdding] = useState(false);
  const both = customer.email !== null && customer.verifiedPhone !== null;
  const missing: SignInMethod = customer.email === null ? 'email' : 'phone';
  const canAdd = !both && options.methods.includes(missing);
  const rows = [
    { kind: 'email', value: customer.email },
    { kind: 'phone', value: customer.verifiedPhone },
  ] as const;

  return (
    <section className="white-card">
      <h2 className="card-title">{t('title')}</h2>
      <ul className="mt-1.5 divide-y divide-line">
        {rows.map(
          ({ kind, value }) =>
            value !== null && (
              <li
                key={kind}
                className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-3 py-1"
              >
                <span className="min-w-0 break-words">{value}</span>
                <span className="text-sm text-stone">{t(`kinds.${kind}`)}</span>
                {access.canRemove && (
                  <RemoveContact
                    kind={kind}
                    onChanged={onChanged}
                    onSignedOut={onSignedOut}
                  />
                )}
              </li>
            ),
        )}
        {canAdd && (
          <li className="flex min-h-[52px] items-center justify-between gap-3">
            <span className="text-stone">{t(`missing.${missing}`)}</span>
            {access.canAdd && (
              <button
                type="button"
                aria-expanded={adding}
                onClick={() => setAdding((open) => !open)}
                className="text-action min-h-11"
              >
                {adding ? t('cancel') : t('add')}
              </button>
            )}
          </li>
        )}
      </ul>
      {both && !access.canRemove && (
        <SignInAgain locale={locale} text={t('removeNeedsEmail')} />
      )}
      {canAdd && !access.canAdd && (
        <SignInAgain locale={locale} text={t('addNeedsSignIn')} />
      )}
      {canAdd && access.canAdd && adding && (
        <AddContact kind={missing} siteKey={options.siteKey} locale={locale} />
      )}
    </section>
  );
}

/** Why the change is not offered, and the way to sign in again. */
export function SignInAgain({
  locale,
  text,
}: {
  locale: string;
  text: string;
}) {
  const t = useTranslations('account.contacts');
  return (
    <p className="text-[15px] text-stone">
      {text}{' '}
      <Link
        to="/$locale/account/sign-in"
        params={{ locale }}
        search={{ redirect: `/${locale}/account` }}
        className="text-blue"
      >
        {t('signInAgain')}
      </Link>
    </p>
  );
}

function RemoveContact({
  kind,
  onChanged,
  onSignedOut,
}: {
  kind: SignInMethod;
  onChanged: () => Promise<void>;
  onSignedOut: () => Promise<void>;
}) {
  const t = useTranslations('account.contacts');
  const remove = useServerFn(removeContact);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ContactErrorCode | 'unknown' | null>(null);

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await remove({ data: { kind } });
      if (result.ok) {
        setAsking(false);
        await onChanged();
      } else if (result.error === 'signed_out') await onSignedOut();
      else setError(result.error);
    } catch {
      setError('unknown');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="basis-full">
      {asking ? (
        <div className="py-2">
          <ConfirmAsk
            text={t(`removeConfirm.${kind}`)}
            yes={t('removeYes')}
            no={t('cancel')}
            busy={busy}
            error={error && t(`errors.${error}`)}
            onYes={() => void submit()}
            onNo={() => {
              setAsking(false);
              setError(null);
            }}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAsking(true)}
          className="text-action min-h-11 text-stone"
        >
          {t(`remove.${kind}`)}
        </button>
      )}
    </div>
  );
}

function AddContact({
  kind,
  siteKey,
  locale,
}: {
  kind: SignInMethod;
  siteKey: string | null;
  locale: string;
}) {
  const t = useTranslations('account.contacts');
  const signIn = useTranslations('account.signIn');
  const send = useServerFn(requestLink);
  const captcha = useCaptcha(siteKey, locale);
  const [address, setAddress] = useState('');
  /** The address the last link went to. */
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<AuthErrorCode | null>(null);
  const [busy, setBusy] = useState(false);
  const byPhone = kind === 'phone';

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !captcha.ready) return;
    setBusy(true);
    setError(null);
    setSentTo(null);
    try {
      const result = await send({
        data: {
          method: kind,
          address,
          locale,
          purpose: 'contact',
          captchaToken: captcha.token,
        },
      });
      if (result.ok) setSentTo(address);
      else setError(result.error);
    } catch {
      setError('unknown');
    } finally {
      captcha.renew();
      setBusy(false);
    }
  }

  function errorText(code: AuthErrorCode): string {
    if (byPhone && (code === 'invalid' || code === 'too_many_requests')) {
      return signIn(`phoneErrors.${code}`);
    }
    return signIn(`errors.${code}`);
  }

  return (
    <form onSubmit={submit} className="mt-1.5 flex flex-col gap-3.5">
      <TextField
        label={signIn(kind)}
        hint={t(`addHint.${kind}`)}
        error={error === 'invalid' ? errorText(error) : undefined}
        type={byPhone ? 'tel' : 'email'}
        // Not `phone`: the profile form on the same page has that field.
        name={byPhone ? 'signInPhone' : 'signInEmail'}
        autoComplete={byPhone ? 'tel' : 'email'}
        required
        minLength={byPhone ? 5 : undefined}
        maxLength={byPhone ? 32 : 254}
        value={address}
        onChange={(event) => setAddress(event.target.value)}
      />
      {captcha.widget}
      <button
        type="submit"
        disabled={busy || !captcha.ready}
        className={`${buttonClass.soft} h-11`}
      >
        {signIn('sendLink')}
      </button>
      {sentTo !== null && (
        <p role="status">{t(`sent.${kind}`, { address: sentTo })}</p>
      )}
      {error && error !== 'invalid' && (
        <p role="alert" className="text-berry">
          {errorText(error)}
        </p>
      )}
    </form>
  );
}
