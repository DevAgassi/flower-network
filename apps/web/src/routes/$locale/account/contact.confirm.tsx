import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { getCustomer } from '#/account/account.functions';
import { SignInAgain } from '#/account/contacts';
import { addContact } from '#/account/contacts.functions';
import type { ContactErrorCode } from '#/account/contacts-logic';
import { useInvalidateCustomer } from '#/account/use-customer';
import { useLinkToken } from '#/account/use-link-token';
import { useInvalidateCart } from '#/cart/use-cart';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { buttonClass } from '#/components/button-class';
import { SmallCard } from '#/components/small-card';
import { seoHead } from '#/seo/seo';

/**
 * Landing page of a contact link (IAM-09):
 * `/{locale}/account/contact/confirm#<token>`. Adds the contact to the account
 * signed in in this browser, after the visitor presses the button. The API
 * accepts the link only from the account that asked for it. When the contact
 * has an account of its own, the page asks before joining the two.
 */
export const Route = createFileRoute('/$locale/account/contact/confirm')({
  loader: {
    // The visitor may have signed in since the last visit.
    staleReloadMode: 'blocking',
    handler: () => getCustomer(),
  },
  head: ({ matches }) => {
    const data = localeDataOf(matches);
    if (!data) return {};
    const t = translatorOf(data);
    return seoHead(siteOf(data), {
      title: `${t('account.contacts.confirm.title')} · ${t('meta.title')}`,
      noindex: true,
    });
  },
  component: ConfirmContact,
});

function ConfirmContact() {
  const t = useTranslations('account.contacts');
  const { locale } = Route.useParams();
  const customer = Route.useLoaderData();
  const navigate = useNavigate();
  const invalidate = useInvalidateCustomer();
  const invalidateCart = useInvalidateCart();
  const add = useServerFn(addContact);
  const { token, missing } = useLinkToken();
  const [error, setError] = useState<ContactErrorCode | 'unknown' | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(join: boolean) {
    if (busy || !token.current) return;
    setBusy(true);
    setError(null);
    try {
      const result = await add({ data: { token: token.current, join } });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      // Joining also changes the cart.
      await Promise.all([invalidate(), invalidateCart()]);
      await navigate({ to: '/$locale/account', params: { locale } });
    } catch {
      setError('unknown');
    } finally {
      setBusy(false);
    }
  }

  /** The link proves its contact, so it can sign in to that contact's account. */
  async function signInWithLink() {
    if (!token.current) return;
    await navigate({
      to: '/$locale/account/sign-in/confirm',
      params: { locale },
      hash: token.current,
    });
  }

  if (missing || error === 'link_invalid') {
    return (
      <SmallCard title={t('confirm.title')}>
        <p role="alert" className="text-stone">
          {t('errors.link_invalid')}
        </p>
        <Link
          to="/$locale/account"
          params={{ locale }}
          className={`${buttonClass.plain} h-11`}
        >
          {t('confirm.toAccount')}
        </Link>
      </SmallCard>
    );
  }

  if (!customer || error === 'signed_out') {
    return (
      <SmallCard title={t('confirm.title')}>
        <p>{t('confirm.signedOut')}</p>
        <SignInAgain locale={locale} text={t('confirm.signedOutOther')} />
        <p className="text-[15px] text-stone">
          {t('confirm.signInWithLinkHint')}
        </p>
        <button
          type="button"
          onClick={() => void signInWithLink()}
          className={`${buttonClass.plain} h-11`}
        >
          {t('confirm.signInWithLink')}
        </button>
      </SmallCard>
    );
  }

  const login = [customer.email, customer.verifiedPhone]
    .filter((contact) => contact !== null)
    .join(', ');

  if (error === 'other_account') {
    return (
      <SmallCard title={t('confirm.joinTitle')}>
        <p className="text-stone">{t('confirm.joinHint', { login })}</p>
        <button
          type="button"
          disabled={busy}
          onClick={() => void submit(true)}
          className={`${buttonClass.buy} h-[54px]`}
        >
          {t('confirm.joinButton')}
        </button>
        <Link
          to="/$locale/account"
          params={{ locale }}
          className={`${buttonClass.plain} h-11`}
        >
          {t('cancel')}
        </Link>
      </SmallCard>
    );
  }

  return (
    <SmallCard title={t('confirm.title')}>
      <p className="text-stone">{t('confirm.hint', { login })}</p>
      {error === 'recent_sign_in_required' ? (
        <div role="alert">
          <SignInAgain locale={locale} text={t(`errors.${error}`)} />
        </div>
      ) : (
        error && (
          <p role="alert" className="text-berry">
            {t(`errors.${error}`)}
          </p>
        )
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() => void submit(false)}
        className={`${buttonClass.buy} h-[54px]`}
      >
        {t('confirm.button')}
      </button>
    </SmallCard>
  );
}
