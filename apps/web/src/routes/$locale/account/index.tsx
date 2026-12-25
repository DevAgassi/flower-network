import {
  Link,
  createFileRoute,
  redirect,
  useNavigate,
  useRouter,
} from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import {
  type CustomerView,
  type MyOrderView,
  deleteAccount,
  getCustomer,
  getSignInOptions,
  listMyOrders,
  signOut,
  updateProfile,
} from '#/account/account.functions';
import { AddressBook } from '#/account/address-book';
import { getAddressBook } from '#/account/address-book.functions';
import { ConfirmAsk } from '#/account/confirm-ask';
import { Contacts, SignInAgain } from '#/account/contacts';
import { getContactAccess } from '#/account/contacts.functions';
import { useInvalidateCustomer } from '#/account/use-customer';
import { getStoreLocations } from '#/cart/cart.functions';
import { useInvalidateCart } from '#/cart/use-cart';
import {
  localeDataOf,
  localeRoute,
  siteOf,
  translatorOf,
} from '#/catalog/locale-data';
import { getMapConfig } from '#/checkout/checkout.functions';
import { orderTone, paymentMatters } from '#/checkout/order-steps';
import { buttonClass } from '#/components/button-class';
import { SelectField, TextField } from '#/components/form-field';
import { nativeName } from '#/components/language-switcher';
import { StateBadge } from '#/components/state-badge';
import { seoHead } from '#/seo/seo';

/** The account page: `/{locale}/account`; signed-out visitors go to sign-in. */
export const Route = createFileRoute('/$locale/account/')({
  loader: {
    // Never the data of the last visit: the lists and the form start from it.
    staleReloadMode: 'blocking',
    handler: async ({ params }) => {
      const { locale } = params;
      const customer = await getCustomer();
      const toSignIn = () =>
        redirect({
          to: '/$locale/account/sign-in',
          params: { locale },
          search: { redirect: `/${locale}/account` },
        });
      if (!customer) throw toSignIn();
      const [orders, book, stores, map, access, options] = await Promise.all([
        listMyOrders({ data: { locale } }),
        getAddressBook(),
        getStoreLocations({ data: { locale } }),
        getMapConfig(),
        getContactAccess(),
        getSignInOptions(),
      ]);
      if (orders.status !== 'ok' || !book || !access) throw toSignIn();
      return {
        customer,
        orders,
        book,
        // The map of a new address shows the stores of the network.
        stores: stores.map(({ latitude, longitude }) => ({
          latitude,
          longitude,
        })),
        map,
        access,
        options,
      };
    },
  },
  head: ({ matches }) => {
    const data = localeDataOf(matches);
    if (!data) return {};
    const t = translatorOf(data);
    return seoHead(siteOf(data), {
      title: `${t('account.title')} · ${t('meta.title')}`,
      noindex: true,
    });
  },
  component: Account,
});

function Account() {
  const t = useTranslations('account');
  const { locale } = Route.useParams();
  const initial = Route.useLoaderData();
  const navigate = useNavigate();
  const invalidate = useInvalidateCustomer();
  const invalidateCart = useInvalidateCart();
  const exit = useServerFn(signOut);
  const remove = useServerFn(deleteAccount);
  const more = useServerFn(listMyOrders);

  const router = useRouter();
  const { customer } = initial;
  const [orders, setOrders] = useState<MyOrderView[]>(initial.orders.items);
  const [cursor, setCursor] = useState(initial.orders.nextCursor);
  const [loadingMore, setLoadingMore] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  // The rule of the API (IAM-09): the same as for removing a contact.
  const deleteNeedsEmail =
    customer.email !== null &&
    customer.verifiedPhone !== null &&
    !initial.access.canRemove;

  /** Without a session the header shows neither the customer nor their cart. */
  const sessionChanged = () => Promise.all([invalidate(), invalidateCart()]);

  async function toSignIn() {
    await sessionChanged();
    await navigate({
      to: '/$locale/account/sign-in',
      params: { locale },
      search: { redirect: `/${locale}/account` },
    });
  }

  async function loadMore() {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await more({ data: { locale, cursor } });
      if (page.status !== 'ok') {
        await toSignIn();
        return;
      }
      setOrders((current) => [...current, ...page.items]);
      setCursor(page.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  }

  /** Guest orders are found by the contacts, so the list changes with them. */
  async function contactsChanged() {
    const [page] = await Promise.all([
      more({ data: { locale } }),
      router.invalidate(),
      invalidate(),
    ]);
    if (page.status !== 'ok') return;
    setOrders(page.items);
    setCursor(page.nextCursor);
  }

  /** `action` answers false when it is refused and the customer stays. */
  async function leave(action: () => Promise<boolean | void>) {
    if (busy) return;
    setBusy(true);
    try {
      if ((await action()) === false) {
        // The page then offers to sign in again instead of the button.
        setConfirmDelete(false);
        await router.invalidate();
        return;
      }
      await sessionChanged();
      await navigate({ to: '/$locale', params: { locale } });
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="card-page">
      <h1 className="page-title">{t('title')}</h1>
      <p className="mt-1 mb-3.5 break-words text-stone md:mb-6">
        {t('signedInAs', {
          login: customer.email ?? customer.verifiedPhone ?? '',
        })}
      </p>
      {/* On a phone the cards of both columns are one list: orders, profile,
          contacts, saved entries, leaving. */}
      <div className="flex flex-col gap-3.5 xl:grid xl:grid-cols-[minmax(0,1fr)_400px] xl:items-start xl:gap-6">
        <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-3.5">
          <section className="white-card">
            <h2 className="card-title">{t('orders')}</h2>
            {orders.length === 0 ? (
              <p className="mt-2 text-stone">{t('noOrders')}</p>
            ) : (
              <ul className="mt-1.5 divide-y divide-line">
                {orders.map((order) => (
                  <li key={order.token}>
                    <OrderRow order={order} locale={locale} />
                  </li>
                ))}
              </ul>
            )}
            {cursor && (
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className={`${buttonClass.plain} mt-3 h-11 max-md:w-full`}
              >
                {t('loadMore')}
              </button>
            )}
          </section>
          <AddressBook
            book={initial.book}
            stores={initial.stores}
            map={initial.map}
            className="max-xl:order-1"
            onSignedOut={toSignIn}
          />
        </div>

        <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-3.5">
          <Profile customer={customer} onSignedOut={toSignIn} />
          <Contacts
            customer={customer}
            access={initial.access}
            options={initial.options}
            locale={locale}
            onChanged={contactsChanged}
            onSignedOut={toSignIn}
          />
          <section className="white-card flex flex-col items-center gap-2 max-xl:order-2">
            <button
              type="button"
              onClick={() => void leave(() => exit())}
              disabled={busy}
              className={`${buttonClass.plain} h-11 w-full`}
            >
              {t('signOut')}
            </button>
            {confirmDelete ? (
              <div className="mt-2 w-full">
                <ConfirmAsk
                  text={t('deleteConfirm')}
                  yes={t('deleteYes')}
                  no={t('deleteCancel')}
                  busy={busy}
                  onYes={() => void leave(() => remove())}
                  onNo={() => setConfirmDelete(false)}
                />
              </div>
            ) : deleteNeedsEmail ? (
              <SignInAgain locale={locale} text={t('deleteNeedsEmail')} />
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="text-action min-h-11 text-berry"
              >
                {t('delete')}
              </button>
            )}
          </section>
        </div>
      </div>
    </article>
  );
}

/** One order of the list: the whole row opens it. */
function OrderRow({ order, locale }: { order: MyOrderView; locale: string }) {
  const t = useTranslations('order');
  return (
    <Link
      to="/$locale/orders/$token"
      params={{ locale, token: order.token }}
      className="flex flex-col gap-1.5 py-3 text-ink hover:text-ink"
    >
      <span className="flex justify-between gap-3">
        <span className="font-medium">{order.number}</span>
        <span className="font-semibold">{order.totalText}</span>
      </span>
      <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-sm text-stone">
        {order.placedAtText}
        <span className="ml-auto flex flex-wrap items-center justify-end gap-x-2.5 gap-y-1">
          <StateBadge tone={orderTone(order.state)}>
            {t(`states.${order.state}`)}
          </StateBadge>
          {paymentMatters(order) && t(`paymentStates.${order.paymentState}`)}
        </span>
      </span>
    </Link>
  );
}

function Profile({
  customer,
  onSignedOut,
}: {
  customer: CustomerView;
  onSignedOut: () => Promise<void>;
}) {
  const t = useTranslations('account');
  const { locales } = localeRoute.useLoaderData();
  const invalidate = useInvalidateCustomer();
  const save = useServerFn(updateProfile);
  const [name, setName] = useState(customer.name ?? '');
  const [phone, setPhone] = useState(customer.phone ?? '');
  const [language, setLanguage] = useState(customer.locale ?? '');
  const [saved, setSaved] = useState<'idle' | 'saved' | 'invalid' | 'failed'>(
    'idle',
  );
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaved('idle');
    try {
      const result = await save({
        data: { name, phone, locale: language || null },
      });
      if (result.ok) {
        setSaved('saved');
        await invalidate();
      } else if (result.error === 'signed_out') {
        await onSignedOut();
      } else {
        setSaved('invalid');
      }
    } catch {
      setSaved('failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="white-card">
      <h2 className="card-title">{t('profile')}</h2>
      <form onSubmit={submit} className="mt-3 flex flex-col gap-3.5">
        <TextField
          label={t('name')}
          name="name"
          autoComplete="name"
          maxLength={200}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          label={t('phone')}
          name="phone"
          type="tel"
          autoComplete="tel"
          maxLength={40}
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
        />
        <SelectField
          label={t('language')}
          name="locale"
          value={language}
          onChange={(event) => setLanguage(event.target.value)}
        >
          <option value="">{t('languageNone')}</option>
          {locales.map((tag) => (
            <option key={tag} value={tag} lang={tag}>
              {nativeName(tag)}
            </option>
          ))}
        </SelectField>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={saving}
            className={`${buttonClass.soft} h-11 min-w-[140px] max-md:w-full`}
          >
            {t('save')}
          </button>
          {saved === 'saved' && (
            <p role="status" className="text-stone">
              {t('saved')}
            </p>
          )}
          {(saved === 'invalid' || saved === 'failed') && (
            <p role="alert" className="text-berry">
              {t(saved === 'invalid' ? 'saveInvalid' : 'saveFailed')}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}
