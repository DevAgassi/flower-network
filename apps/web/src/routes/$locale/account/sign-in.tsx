import { createFileRoute } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { getCaptcha, requestLink } from '#/account/account.functions';
import { type AuthErrorCode, safeRedirectPath } from '#/account/account-logic';
import { useCaptcha } from '#/account/use-captcha';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { seoHead } from '#/seo/seo';

/** Sign-in by an emailed one-time link: `/{locale}/account/sign-in`. */
export const Route = createFileRoute('/$locale/account/sign-in')({
  // Always return the key: the router merges this result over the raw search
  // of the root route, so an omitted key would keep the unsanitized value.
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => ({
    redirect: safeRedirectPath(search.redirect) ?? undefined,
  }),
  loader: () => getCaptcha(),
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
  const { locale } = Route.useParams();
  const { redirect } = Route.useSearch();
  const send = useServerFn(requestLink);
  const [sent, setSent] = useState(false);
  const [email, setEmail] = useState('');
  const [error, setError] = useState<AuthErrorCode | null>(null);
  const [busy, setBusy] = useState(false);
  const { siteKey } = Route.useLoaderData();
  const captcha = useCaptcha(siteKey, locale);

  async function submit(event?: React.FormEvent) {
    event?.preventDefault();
    if (busy || !captcha.ready) return;
    setBusy(true);
    setError(null);
    try {
      // The redirect is a same-site path (validateSearch); the API checks it too.
      const result = await send({
        data: {
          email,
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

  return (
    <section>
      <h1 className="text-3xl font-bold">
        {sent ? t('sentTitle') : t('title')}
      </h1>
      {error && (
        <p role="alert" className="mt-3 text-red-700">
          {t(`errors.${error}`)}
        </p>
      )}
      {sent ? (
        <div className="mt-4">
          <p>{t('sentHint', { email })}</p>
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
            {t('changeEmail')}
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-4">
          <p>{t('emailHint')}</p>
          <label className="mt-3 block">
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
