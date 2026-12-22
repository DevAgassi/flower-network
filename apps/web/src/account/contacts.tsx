import { Link } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import {
  type CustomerView,
  requestLink,
  type SignInMethod,
} from './account.functions';
import type { AuthErrorCode } from './account-logic';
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
  const both = customer.email !== null && customer.verifiedPhone !== null;
  const missing: SignInMethod = customer.email === null ? 'email' : 'phone';
  const rows = [
    { kind: 'email', value: customer.email },
    { kind: 'phone', value: customer.verifiedPhone },
  ] as const;

  return (
    <section>
      <h2 className="mt-6 text-xl font-semibold">{t('title')}</h2>
      <ul className="mt-2">
        {rows.map(
          ({ kind, value }) =>
            value !== null && (
              <li key={kind} className="flex flex-wrap items-center gap-3 py-1">
                <span>
                  {t(`kinds.${kind}`)}: {value}
                </span>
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
      </ul>
      {both && !access.canRemove && (
        <SignInAgain locale={locale} text={t('removeNeedsEmail')} />
      )}
      {!both && options.methods.includes(missing) && (
        <>
          <p className="mt-2">{t(`addHint.${missing}`)}</p>
          {access.canAdd ? (
            <AddContact
              kind={missing}
              siteKey={options.siteKey}
              locale={locale}
            />
          ) : (
            <SignInAgain locale={locale} text={t('addNeedsSignIn')} />
          )}
        </>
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
    <p className="mt-2">
      {text}{' '}
      <Link
        to="/$locale/account/sign-in"
        params={{ locale }}
        search={{ redirect: `/${locale}/account` }}
        className="underline"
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

  if (!asking) {
    return (
      <button
        type="button"
        onClick={() => setAsking(true)}
        className="text-red-700 underline"
      >
        {t(`remove.${kind}`)}
      </button>
    );
  }
  return (
    <span role="alertdialog" className="flex flex-wrap items-center gap-2">
      <span>{t(`removeConfirm.${kind}`)}</span>
      <button
        type="button"
        disabled={busy}
        onClick={() => void submit()}
        className="rounded bg-red-700 px-4 py-2 text-white disabled:opacity-40"
      >
        {t('removeYes')}
      </button>
      <button
        type="button"
        onClick={() => {
          setAsking(false);
          setError(null);
        }}
        className="underline"
      >
        {t('cancel')}
      </button>
      {error && (
        <span role="alert" className="text-red-700">
          {t(`errors.${error}`)}
        </span>
      )}
    </span>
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
    <form onSubmit={submit} className="mt-2">
      <label className="block">
        {signIn(kind)}
        <input
          type={byPhone ? 'tel' : 'email'}
          // Not `phone`: the profile form on the same page has that field.
          name={byPhone ? 'signInPhone' : 'signInEmail'}
          autoComplete={byPhone ? 'tel' : 'email'}
          required
          minLength={byPhone ? 5 : undefined}
          maxLength={byPhone ? 32 : 254}
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          className="mt-1 w-full max-w-sm rounded border px-3 py-2"
        />
      </label>
      <button
        type="submit"
        disabled={busy || !captcha.ready}
        className="mt-3 rounded border px-4 py-2 disabled:opacity-40"
      >
        {signIn('sendLink')}
      </button>
      {sentTo !== null && (
        <p role="status" className="mt-2">
          {t(`sent.${kind}`, { address: sentTo })}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-red-700">
          {errorText(error)}
        </p>
      )}
      {captcha.widget}
    </form>
  );
}
