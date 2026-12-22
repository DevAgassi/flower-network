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
      // The map of a new address starts at a store of the network.
      const [store] = stores;
      const center = store
        ? { latitude: store.latitude, longitude: store.longitude }
        : null;
      return { customer, orders, book, center, map, access, options };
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

const inputClass = 'mt-1 w-full max-w-sm rounded border px-3 py-2';

function Account() {
  const t = useTranslations('account');
  const { locale } = Route.useParams();
  const { locales } = localeRoute.useLoaderData();
  const orderLabels = useTranslations('order');
  const initial = Route.useLoaderData();
  const navigate = useNavigate();
  const invalidate = useInvalidateCustomer();
  const invalidateCart = useInvalidateCart();
  const save = useServerFn(updateProfile);
  const exit = useServerFn(signOut);
  const remove = useServerFn(deleteAccount);
  const more = useServerFn(listMyOrders);

  const router = useRouter();
  const { customer } = initial;
  const [name, setName] = useState(customer.name ?? '');
  const [phone, setPhone] = useState(customer.phone ?? '');
  const [language, setLanguage] = useState(customer.locale ?? '');
  const [saved, setSaved] = useState<'idle' | 'saved' | 'invalid' | 'failed'>(
    'idle',
  );
  const [saving, setSaving] = useState(false);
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
        await toSignIn();
      } else {
        setSaved('invalid');
      }
    } catch {
      setSaved('failed');
    } finally {
      setSaving(false);
    }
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
    <article>
      <h1 className="text-3xl font-bold">{t('title')}</h1>
      <p className="mt-2">
        {t('signedInAs', {
          login: customer.email ?? customer.verifiedPhone ?? '',
        })}
      </p>

      <h2 className="mt-6 text-xl font-semibold">{t('profile')}</h2>
      <form onSubmit={submit} className="mt-2">
        <label className="block">
          {t('name')}
          <input
            name="name"
            autoComplete="name"
            maxLength={200}
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={inputClass}
          />
        </label>
        <label className="mt-3 block">
          {t('phone')}
          <input
            name="phone"
            type="tel"
            autoComplete="tel"
            maxLength={40}
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            className={inputClass}
          />
        </label>
        <label className="mt-3 block">
          {t('language')}
          <select
            name="locale"
            value={language}
            onChange={(event) => setLanguage(event.target.value)}
            className={inputClass}
          >
            <option value="">{t('languageNone')}</option>
            {locales.map((tag) => (
              <option key={tag} value={tag}>
                {tag}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          disabled={saving}
          className="mt-4 rounded bg-neutral-900 px-5 py-2 text-white disabled:opacity-40"
        >
          {t('save')}
        </button>
        {saved === 'saved' && (
          <p role="status" className="mt-2">
            {t('saved')}
          </p>
        )}
        {(saved === 'invalid' || saved === 'failed') && (
          <p role="alert" className="mt-2 text-red-700">
            {t(saved === 'invalid' ? 'saveInvalid' : 'saveFailed')}
          </p>
        )}
      </form>

      <Contacts
        customer={customer}
        access={initial.access}
        options={initial.options}
        locale={locale}
        onChanged={contactsChanged}
        onSignedOut={toSignIn}
      />

      <AddressBook
        book={initial.book}
        center={initial.center}
        map={initial.map}
        onSignedOut={toSignIn}
      />

      <h2 className="mt-6 text-xl font-semibold">{t('orders')}</h2>
      {orders.length === 0 ? (
        <p className="mt-2">{t('noOrders')}</p>
      ) : (
        <ul className="mt-2 divide-y">
          {orders.map((order) => (
            <li
              key={order.token}
              className="flex flex-wrap justify-between gap-2 py-2"
            >
              <span>
                <Link
                  to="/$locale/orders/$token"
                  params={{ locale, token: order.token }}
                  className="underline"
                >
                  {t('orderNumber', { number: order.number })}
                </Link>
                <span className="block text-sm text-neutral-600">
                  {order.placedAtText}
                </span>
              </span>
              <span className="text-right">
                {order.totalText}
                <span className="block text-sm text-neutral-600">
                  {orderLabels(`states.${order.state}`)} ·{' '}
                  {orderLabels(`paymentStates.${order.paymentState}`)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {cursor && (
        <button
          type="button"
          onClick={() => void loadMore()}
          disabled={loadingMore}
          className="mt-3 rounded border px-4 py-2 disabled:opacity-40"
        >
          {t('loadMore')}
        </button>
      )}

      <div className="mt-8 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void leave(() => exit())}
          disabled={busy}
          className="rounded border px-4 py-2 disabled:opacity-40"
        >
          {t('signOut')}
        </button>
        {confirmDelete ? (
          <span
            role="alertdialog"
            className="flex flex-wrap items-center gap-2"
          >
            <span>{t('deleteConfirm')}</span>
            <button
              type="button"
              onClick={() => void leave(() => remove())}
              disabled={busy}
              className="rounded bg-red-700 px-4 py-2 text-white disabled:opacity-40"
            >
              {t('deleteYes')}
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="underline"
            >
              {t('deleteCancel')}
            </button>
          </span>
        ) : deleteNeedsEmail ? (
          <SignInAgain locale={locale} text={t('deleteNeedsEmail')} />
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="text-red-700 underline"
          >
            {t('delete')}
          </button>
        )}
      </div>
    </article>
  );
}
