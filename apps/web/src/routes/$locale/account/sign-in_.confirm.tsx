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
import { buttonClass } from '#/components/button-class';
import { SmallCard } from '#/components/small-card';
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
      <SmallCard title={t('confirm.invalidTitle')}>
        <p role="alert" className="text-stone">
          {t('confirm.invalidHint')}
        </p>
        <Link
          to="/$locale/account/sign-in"
          params={{ locale }}
          search={{ redirect: undefined }}
          className={`${buttonClass.buy} h-[54px]`}
        >
          {t('confirm.requestNew')}
        </Link>
      </SmallCard>
    );
  }

  return (
    <SmallCard title={t('confirm.title')}>
      <p className="text-stone">{t('confirm.hint')}</p>
      {error && (
        <p role="alert" className="text-berry">
          {t(`errors.${error}`)}
        </p>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() => void submit()}
        className={`${buttonClass.buy} h-[54px]`}
      >
        {t('confirm.button')}
      </button>
    </SmallCard>
  );
}
