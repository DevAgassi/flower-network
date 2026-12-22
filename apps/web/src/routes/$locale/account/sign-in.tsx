import { createFileRoute } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import {
  getSignInOptions,
  requestLink,
  type SignInMethod,
} from '#/account/account.functions';
import { type AuthErrorCode, safeRedirectPath } from '#/account/account-logic';
import { useCaptcha } from '#/account/use-captcha';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { seoHead } from '#/seo/seo';

/** Sign-in by a one-time link sent to an email or a phone: `/{locale}/account/sign-in`. */
export const Route = createFileRoute('/$locale/account/sign-in')({
  // Always return the key: the router merges this result over the raw search
  // of the root route, so an omitted key would keep the unsanitized value.
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => ({
    redirect: safeRedirectPath(search.redirect) ?? undefined,
  }),
  loader: () => getSignInOptions(),
  head: ({ matches }) => {
    const data = localeDataOf(matches);
    if (!data) return {};
    const t = translatorOf(data);
    return seoHead(siteOf(data), {
      title: `${t('account.signIn.title')} · ${t('meta.title')}`,
      noindex: true,
    });
  },
  component: SignIn,
});

const inputClass = 'mt-1 w-full max-w-sm rounded border px-3 py-2';

function SignIn() {
  const t = useTranslations('account.signIn');
  const { methods } = Route.useLoaderData();
  const [first] = methods;
  if (!first) {
    return (
      <section>
        <h1 className="text-3xl font-bold">{t('title')}</h1>
        <p className="mt-4">{t('off')}</p>
      </section>
    );
  }
  return <SignInForm methods={methods} initialMethod={first} />;
}

function SignInForm({
  methods,
  initialMethod,
}: {
  methods: SignInMethod[];
  initialMethod: SignInMethod;
}) {
  const t = useTranslations('account.signIn');
  const { locale } = Route.useParams();
  const { redirect } = Route.useSearch();
  const send = useServerFn(requestLink);
  const [sent, setSent] = useState(false);
  const [method, setMethod] = useState(initialMethod);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<AuthErrorCode | null>(null);
  const [busy, setBusy] = useState(false);
  const { siteKey } = Route.useLoaderData();
  const captcha = useCaptcha(siteKey, locale);
  const byPhone = method === 'phone';

  async function submit(event?: React.FormEvent) {
    event?.preventDefault();
    if (busy || !captcha.ready) return;
    setBusy(true);
    setError(null);
    try {
      // The redirect is a same-site path (validateSearch); the API checks it too.
      const result = await send({
        data: {
          method,
          address: byPhone ? phone : email,
          locale,
          returnTo: safeRedirectPath(redirect) ?? undefined,
          captchaToken: captcha.token,
        },
      });
      if (result.ok) setSent(true);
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
      return t(`phoneErrors.${code}`);
    }
    return t(`errors.${code}`);
  }

  const sentTitle = byPhone ? t('phoneSentTitle') : t('sentTitle');

  return (
    <section>
      <h1 className="text-3xl font-bold">{sent ? sentTitle : t('title')}</h1>
      {error && (
        <p role="alert" className="mt-3 text-red-700">
          {errorText(error)}
        </p>
      )}
      {sent ? (
        <div className="mt-4">
          <p>
            {byPhone ? t('phoneSentHint', { phone }) : t('sentHint', { email })}
          </p>
          <button
            type="button"
            disabled={busy || !captcha.ready}
            onClick={() => void submit()}
            className="mt-4 rounded bg-neutral-900 px-5 py-2 text-white disabled:opacity-40"
          >
            {t('sendAgain')}
          </button>
          <button
            type="button"
            onClick={() => {
              setSent(false);
              setError(null);
            }}
            className="ml-3 underline"
          >
            {byPhone ? t('changePhone') : t('changeEmail')}
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-4">
          {methods.length > 1 && (
            <fieldset className="mb-4">
              <legend>{t('method')}</legend>
              {methods.map((value) => (
                <label key={value} className="mr-4">
                  <input
                    type="radio"
                    name="method"
                    value={value}
                    checked={method === value}
                    // A link on its way belongs to the method it was sent by.
                    disabled={busy}
                    onChange={() => {
                      setMethod(value);
                      setError(null);
                    }}
                  />{' '}
                  {t(`methods.${value}`)}
                </label>
              ))}
            </fieldset>
          )}
          <p>{byPhone ? t('phoneHint') : t('emailHint')}</p>
          {byPhone ? (
            <label key="phone" className="mt-3 block">
              {t('phone')}
              <input
                type="tel"
                name="phone"
                autoComplete="tel"
                required
                minLength={5}
                maxLength={32}
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                className={inputClass}
              />
            </label>
          ) : (
            <label key="email" className="mt-3 block">
              {t('email')}
              <input
                type="email"
                name="email"
                autoComplete="email"
                required
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className={inputClass}
              />
            </label>
          )}
          <button
            type="submit"
            disabled={busy || !captcha.ready}
            className="mt-4 rounded bg-neutral-900 px-5 py-2 text-white disabled:opacity-40"
          >
            {t('sendLink')}
          </button>
        </form>
      )}
      {/* Outside both views, so the widget survives the switch between them. */}
      {captcha.widget}
    </section>
  );
}
