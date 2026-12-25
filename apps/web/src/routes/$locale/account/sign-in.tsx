import { createFileRoute } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { type ReactNode, useState } from 'react';
import { useTranslations } from 'use-intl';
import {
  getSignInOptions,
  requestLink,
  type SignInMethod,
} from '#/account/account.functions';
import { type AuthErrorCode, safeRedirectPath } from '#/account/account-logic';
import { useCaptcha } from '#/account/use-captcha';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { buttonClass } from '#/components/button-class';
import { Pill } from '#/components/choice';
import { TextField } from '#/components/form-field';
import { MailIcon } from '#/components/icons';
import { SmallCard } from '#/components/small-card';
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

function SignIn() {
  const t = useTranslations('account.signIn');
  const { methods } = Route.useLoaderData();
  const [first] = methods;
  if (!first) {
    return (
      <SmallCard title={t('title')}>
        <p>{t('off')}</p>
      </SmallCard>
    );
  }
  return <SignInForm methods={methods} initialMethod={first} />;
}

const strong = (text: ReactNode) => (
  <strong className="font-medium break-words text-ink">{text}</strong>
);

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
  // What was typed is wrong: the field says it.
  const fieldError =
    !sent && error === 'invalid' ? errorText('invalid') : undefined;
  const failure = error && !fieldError && (
    <p role="alert" className="text-berry">
      {errorText(error)}
    </p>
  );

  return (
    <SmallCard
      title={sent ? sentTitle : t('title')}
      icon={sent && <MailIcon />}
    >
      {sent ? (
        <>
          <p role="status" className="text-stone">
            {byPhone
              ? t.rich('phoneSentHint', { phone, b: strong })
              : t.rich('sentHint', { email, b: strong })}
          </p>
          {failure}
          <button
            type="button"
            disabled={busy || !captcha.ready}
            onClick={() => void submit()}
            className={`${buttonClass.soft} h-11`}
          >
            {t('sendAgain')}
          </button>
          <button
            type="button"
            onClick={() => {
              setSent(false);
              setError(null);
            }}
            className={`${buttonClass.plain} h-11`}
          >
            {byPhone ? t('changePhone') : t('changeEmail')}
          </button>
        </>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-[18px]">
          {methods.length > 1 && (
            <div
              role="group"
              aria-label={t('method')}
              className="grid grid-cols-2 gap-2"
            >
              {methods.map((value) => (
                <Pill
                  key={value}
                  chosen={method === value}
                  aria-disabled={busy}
                  onClick={() => {
                    // A link on its way belongs to the method it was sent by.
                    if (busy) return;
                    setMethod(value);
                    setError(null);
                  }}
                >
                  {t(`methods.${value}`)}
                </Pill>
              ))}
            </div>
          )}
          <p className="text-stone">
            {byPhone ? t('phoneHint') : t('emailHint')}
          </p>
          {byPhone ? (
            <TextField
              key="phone"
              label={t('phone')}
              error={fieldError}
              type="tel"
              name="phone"
              autoComplete="tel"
              required
              minLength={5}
              maxLength={32}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          ) : (
            <TextField
              key="email"
              label={t('email')}
              error={fieldError}
              type="email"
              name="email"
              autoComplete="email"
              required
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          )}
          {failure}
          <button
            type="submit"
            disabled={busy || !captcha.ready}
            className={`${buttonClass.buy} h-[54px]`}
          >
            {t('sendLink')}
          </button>
        </form>
      )}
      {/* Outside both views, so the widget survives the switch between them. */}
      {captcha.widget}
      {!sent && (
        <p className="text-center text-sm text-stone">{t('guestHint')}</p>
      )}
    </SmallCard>
  );
}
