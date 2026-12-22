import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { confirmLink, getCustomer } from '#/account/account.functions';
import { type AuthErrorCode, safeRedirectPath } from '#/account/account-logic';
import { useInvalidateCustomer } from '#/account/use-customer';
import { useLinkToken } from '#/account/use-link-token';
import { useInvalidateCart } from '#/cart/use-cart';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { seoHead } from '#/seo/seo';

/**
 * Landing page of the emailed link: `/{locale}/account/sign-in/confirm#<token>`.
 * The trailing underscore of the file name keeps it from nesting inside the
 * sign-in page. The token is in the fragment, so it never reaches a server
 * or a `Referer`; it is read here and removed from the address bar. Nothing
 * is submitted on load (mail scanners open links): the visitor presses the
 * button.
 */
export const Route = createFileRoute('/$locale/account/sign-in_/confirm')({
  head: ({ matches }) => {
    const data = localeDataOf(matches);
    if (!data) return {};
    const t = translatorOf(data);
    return seoHead(siteOf(data), {
      title: `${t('account.signIn.confirm.title')} · ${t('meta.title')}`,
      noindex: true,
    });
  },
  component: Confirm,
});

function Confirm() {
  const t = useTranslations('account.signIn');
  const { locale } = Route.useParams();
  const navigate = useNavigate();
  const invalidate = useInvalidateCustomer();
  const invalidateCart = useInvalidateCart();
  const confirm = useServerFn(confirmLink);
  const fetchCustomer = useServerFn(getCustomer);
  const { token, missing } = useLinkToken();
  const [refused, setRefused] = useState(false);
  const invalid = missing || refused;
  const [error, setError] = useState<AuthErrorCode | null>(null);
  const [busy, setBusy] = useState(false);

  async function goOn(returnTo: string | null) {
    // The badge fetch also moves a guest cart into the account (IAM-07).
    await Promise.all([invalidate(), invalidateCart()]);
    const target = safeRedirectPath(returnTo);
    if (target) await navigate({ href: target });
    else await navigate({ to: '/$locale/account', params: { locale } });
  }

  async function submit() {
    if (busy || !token.current) return;
    setBusy(true);
    setError(null);
    try {
      const result = await confirm({ data: { token: token.current } });
      if (result.ok) {
        await goOn(result.returnTo);
      } else if (result.error === 'link_invalid') {
        // A used link of a visitor who is already signed in is no problem.
        if (await fetchCustomer()) await goOn(null);
        else setRefused(true);
      } else {
        setError(result.error);
      }
    } catch {
      setError('unknown');
    } finally {
      setBusy(false);
    }
  }

  if (invalid) {
    return (
      <section>
        <h1 className="text-3xl font-bold">{t('confirm.invalidTitle')}</h1>
        <p role="alert" className="mt-3">
          {t('confirm.invalidHint')}
        </p>
        <Link
          to="/$locale/account/sign-in"
          params={{ locale }}
          search={{ redirect: undefined }}
          className="mt-4 inline-block underline"
        >
          {t('confirm.requestNew')}
        </Link>
      </section>
    );
  }

  return (
    <section>
      <h1 className="text-3xl font-bold">{t('confirm.title')}</h1>
      <p className="mt-3">{t('confirm.hint')}</p>
      {error && (
        <p role="alert" className="mt-3 text-red-700">
          {t(`errors.${error}`)}
        </p>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() => void submit()}
        className="mt-4 rounded bg-neutral-900 px-5 py-2 text-white disabled:opacity-40"
      >
        {t('confirm.button')}
      </button>
    </section>
  );
}
