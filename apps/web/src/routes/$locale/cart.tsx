import { Link, createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import {
  getCart,
  getStoreLocations,
  removeCartItem,
  setCartItem,
  setCartLocation,
} from '#/cart/cart.functions';
import { MAX_LINE_QTY } from '#/cart/cart-logic';
import type { CartWriteResult } from '#/cart/cart-logic';
import { useInvalidateCart } from '#/cart/use-cart';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { seoHead } from '#/seo/seo';

/** The cart: `/{locale}/cart`, private to the visitor, never indexed. */
export const Route = createFileRoute('/$locale/cart')({
  loader: async ({ params }) => {
    const data = { locale: params.locale };
    const [cart, stores] = await Promise.all([
      getCart({ data }),
      getStoreLocations({ data }),
    ]);
    return { cart, stores };
  },
  head: ({ matches }) => {
    const data = localeDataOf(matches);
    if (!data) return {};
    return seoHead(siteOf(data), {
      title: `${translatorOf(data)('cart.title')} · ${translatorOf(data)('meta.title')}`,
      noindex: true,
    });
  },
  component: CartView,
});

function CartView() {
  const t = useTranslations('cart');
  const { locale } = Route.useParams();
  const { cart, stores } = Route.useLoaderData();
  const router = useRouter();
  const invalidateBadge = useInvalidateCart();
  const setItem = useServerFn(setCartItem);
  const removeItem = useServerFn(removeCartItem);
  const setLocation = useServerFn(setCartLocation);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<CartWriteResult | unknown>) {
    setBusy(true);
    setError(null);
    try {
      const result = (await action()) as CartWriteResult | null;
      if (result && 'ok' in result && !result.ok) {
        setError(t(`errors.${result.error}`));
      }
      await Promise.all([router.invalidate(), invalidateBadge()]);
    } catch {
      setError(t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  if (!cart || cart.items.length === 0) {
    return (
      <section>
        <h1 className="text-3xl font-bold">{t('title')}</h1>
        <p className="mt-4">{t('empty')}</p>
        <Link
          to="/$locale/products"
          params={{ locale }}
          className="mt-4 inline-block underline"
        >
          {t('browse')}
        </Link>
      </section>
    );
  }

  return (
    <section>
      <h1 className="text-3xl font-bold">{t('title')}</h1>
      {error && (
        <p
          role="alert"
          className="mt-4 rounded border border-red-300 p-3 text-red-700"
        >
          {error}
        </p>
      )}
      <ul className="mt-6 divide-y">
        {cart.items.map((item) => (
          <li
            key={item.variantId}
            className="flex flex-wrap items-center gap-4 py-4"
          >
            <div className="min-w-48 flex-1">
              <p className="font-medium">{item.productName}</p>
              <p className="text-xs text-neutral-500">
                {t('sku', { sku: item.sku })}
              </p>
              {item.unitPriceText && (
                <p className="text-sm">
                  {t('unitPrice', { price: item.unitPriceText })}
                </p>
              )}
              {item.issues.map((issue) => (
                <p key={issue} className="text-sm text-red-700">
                  {t(`lineIssues.${issue}`, {
                    available: item.availableQty ?? 0,
                  })}
                </p>
              ))}
            </div>
            <div
              className="flex items-center"
              role="group"
              aria-label={t('quantity')}
            >
              <button
                type="button"
                disabled={busy || item.qty <= 1}
                aria-label={t('decrease')}
                onClick={() =>
                  void run(() =>
                    setItem({
                      data: {
                        locale,
                        variantId: item.variantId,
                        qty: item.qty - 1,
                      },
                    }),
                  )
                }
                className="rounded-l border px-3 py-1 disabled:opacity-40"
              >
                −
              </button>
              <span className="w-12 border-y px-2 py-1 text-center">
                {item.qty}
              </span>
              <button
                type="button"
                disabled={busy || item.qty >= MAX_LINE_QTY}
                aria-label={t('increase')}
                onClick={() =>
                  void run(() =>
                    setItem({
                      data: {
                        locale,
                        variantId: item.variantId,
                        qty: item.qty + 1,
                      },
                    }),
                  )
                }
                className="rounded-r border px-3 py-1 disabled:opacity-40"
              >
                +
              </button>
            </div>
            <p className="w-28 text-right font-medium">
              {item.totalText ?? '—'}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(() =>
                  removeItem({ data: { locale, variantId: item.variantId } }),
                )
              }
              className="text-sm underline disabled:opacity-40"
            >
              {t('remove')}
            </button>
          </li>
        ))}
      </ul>

      <fieldset className="mt-6" disabled={busy}>
        <legend className="font-medium">{t('store')}</legend>
        <div className="mt-2 space-y-2">
          {stores.map((store) => (
            <label key={store.id} className="flex items-start gap-2">
              <input
                type="radio"
                name="store"
                value={store.id}
                checked={cart.locationId === store.id}
                onChange={() =>
                  void run(() =>
                    setLocation({ data: { locale, locationId: store.id } }),
                  )
                }
                className="mt-1"
              />
              <span>
                {store.name}
                <span className="block text-sm text-neutral-600">
                  {store.address}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {cart.issues.length > 0 && (
        <ul className="mt-4 space-y-1 text-sm text-red-700">
          {cart.issues.map((issue) => (
            <li key={issue}>{t(`issues.${issue}`)}</li>
          ))}
        </ul>
      )}

      <dl className="mt-6 max-w-sm space-y-1">
        <div className="flex justify-between">
          <dt>{t('itemTotal')}</dt>
          <dd>{cart.itemTotalText}</dd>
        </div>
        <div className="flex justify-between text-lg font-bold">
          <dt>{t('total')}</dt>
          <dd>{cart.totalText}</dd>
        </div>
      </dl>

      {cart.checkoutReady ? (
        <Link
          to="/$locale/checkout"
          params={{ locale }}
          className="mt-6 inline-block rounded bg-neutral-900 px-5 py-2 text-white"
        >
          {t('checkout')}
        </Link>
      ) : (
        <span
          aria-disabled="true"
          className="mt-6 inline-block rounded bg-neutral-900 px-5 py-2 text-white opacity-40"
        >
          {t('checkout')}
        </span>
      )}
    </section>
  );
}
