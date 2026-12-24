import { createFileRoute, notFound, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';
import { paymentReturnPath, safeRedirectUrl } from '#/checkout/checkout-logic';
import { getGuestOrder, startPayment } from '#/checkout/checkout.functions';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { NotFoundPage } from '#/components/not-found-page';
import { seoHead } from '#/seo/seo';

/**
 * Status page of an order: `/{locale}/orders/{token}`. The token is the
 * guest link; the page is never indexed and its `head` uses a path without
 * the token, so canonical, hreflang and og:url do not leak it.
 */
export const Route = createFileRoute('/$locale/orders/$token')({
  // `?payment=return`: the provider sent the customer back to this page.
  validateSearch: (search: Record<string, unknown>): { payment?: 'return' } =>
    search.payment === 'return' ? { payment: 'return' } : {},
  server: {
    handlers: {
      // WayForPay sends the customer back with a form (PAY-05). Its fields are
      // not signed, so they are not read: the order itself knows the outcome.
      // The redirect turns the POST into an ordinary visit that can be reloaded.
      POST: ({ params }) =>
        new Response(null, {
          status: 303,
          headers: { Location: paymentReturnPath(params) },
        }),
    },
  },
  loader: async ({ params }) => {
    const order = await getGuestOrder({
      data: { locale: params.locale, token: params.token },
    });
    if (!order) throw notFound();
    return order;
  },
  head: ({ matches }) => {
    const data = localeDataOf(matches);
    if (!data) return {};
    const t = translatorOf(data);
    return seoHead(siteOf(data), {
      title: `${t('order.title')} · ${t('meta.title')}`,
      noindex: true,
    });
  },
  component: OrderStatus,
  notFoundComponent: NotFoundPage,
});

/** How often and for how long the page re-reads an order whose payment is being confirmed. */
const CONFIRM_POLL_MS = 3000;
const CONFIRM_POLL_LIMIT_MS = 60_000;

function OrderStatus() {
  const t = useTranslations('order');
  const order = Route.useLoaderData();
  const { token, locale } = Route.useParams();
  const { payment } = Route.useSearch();
  const router = useRouter();
  const pay = useServerFn(startPayment);
  const [paying, setPaying] = useState(false);
  const [payFailed, setPayFailed] = useState(false);
  const [confirmTimedOut, setConfirmTimedOut] = useState(false);

  // Back from the provider while its webhook has not arrived yet: re-read the
  // order every few seconds for a minute, then ask the customer to refresh.
  const confirming =
    payment === 'return' &&
    order.state === 'placed' &&
    order.paymentState === 'pending';
  useEffect(() => {
    if (!confirming) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - startedAt >= CONFIRM_POLL_LIMIT_MS) {
        clearInterval(timer);
        setConfirmTimedOut(true);
        return;
      }
      void router.invalidate();
    }, CONFIRM_POLL_MS);
    return () => clearInterval(timer);
  }, [confirming, router]);

  const providers = order.paymentProviders;
  const providerLabel = (name: string) =>
    name === 'liqpay' ||
    name === 'monobank' ||
    name === 'wayforpay' ||
    name === 'fake'
      ? t(`paymentProviders.${name}`)
      : name;

  async function payNow(provider?: string) {
    if (paying) return;
    setPaying(true);
    setPayFailed(false);
    try {
      const result = await pay({ data: { token, provider, locale } });
      const url = safeRedirectUrl(result.redirectUrl);
      if (url) {
        window.location.assign(url);
        return;
      }
      setPayFailed(!result.ok);
      await router.invalidate();
    } catch {
      setPayFailed(true);
    } finally {
      setPaying(false);
    }
  }

  return (
    <article>
      <h1 className="text-3xl font-bold">{t('title')}</h1>
      <p className="mt-2 text-xl">{t('number', { number: order.number })}</p>
      <dl className="mt-4 space-y-2">
        <div>
          <dt className="text-sm text-neutral-600">{t('state')}</dt>
          <dd>{t(`states.${order.state}`)}</dd>
        </div>
        {order.store && (
          <div>
            <dt className="text-sm text-neutral-600">{t('store')}</dt>
            <dd>
              {order.store.name}
              <span className="block text-sm text-neutral-600">
                {order.store.address}
              </span>
            </dd>
          </div>
        )}
        <div>
          <dt className="text-sm text-neutral-600">{t('method')}</dt>
          <dd>{t(`methods.${order.method}`)}</dd>
        </div>
        <div>
          <dt className="text-sm text-neutral-600">{t('paymentMethod')}</dt>
          <dd>{t(`paymentMethods.${order.paymentMethod}`)}</dd>
        </div>
        <div>
          <dt className="text-sm text-neutral-600">{t('paymentState')}</dt>
          <dd>{t(`paymentStates.${order.paymentState}`)}</dd>
        </div>
        {order.slotText && (
          <div>
            <dt className="text-sm text-neutral-600">{t('slot')}</dt>
            <dd>{order.slotText}</dd>
          </div>
        )}
      </dl>

      {order.awaitingPayment && (
        <section className="mt-4 rounded border p-3">
          {order.paymentState === 'failed' && (
            <p role="alert" className="text-red-700">
              {t('paymentFailed')}
            </p>
          )}
          {payFailed && order.paymentState !== 'failed' && (
            <p role="alert" className="text-red-700">
              {t('paymentFailed')}
            </p>
          )}
          {order.paymentDeadlineText && (
            <p className="font-semibold">
              {t('payBy', { date: order.paymentDeadlineText })}
            </p>
          )}
          {confirming && (
            <p role="status" className="font-semibold">
              {confirmTimedOut
                ? t('confirmingPaymentSlow')
                : t('confirmingPayment')}
            </p>
          )}
          {providers.length > 1 ? (
            providers.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => void payNow(name)}
                disabled={paying}
                className="mr-2 mt-2 rounded bg-neutral-900 px-5 py-2 text-white disabled:opacity-40"
              >
                {paying
                  ? t('paying')
                  : t('payWith', { provider: providerLabel(name) })}
              </button>
            ))
          ) : (
            <button
              type="button"
              onClick={() => void payNow()}
              disabled={paying}
              className="mt-2 rounded bg-neutral-900 px-5 py-2 text-white disabled:opacity-40"
            >
              {paying ? t('paying') : t('payNow')}
            </button>
          )}
        </section>
      )}

      {order.pickupByText && (
        <p className="mt-4 font-semibold">
          {t('pickupBy', { date: order.pickupByText })}
        </p>
      )}

      <h2 className="mt-6 text-xl font-semibold">{t('items')}</h2>
      <ul className="mt-2 divide-y">
        {order.items.map((item) => (
          <li
            key={item.id}
            className="flex flex-wrap justify-between gap-2 py-2"
          >
            <span>
              {item.productName} × {item.qty}
              <span className="block text-xs text-neutral-500">
                {t('sku', { sku: item.sku })}
              </span>
            </span>
            <span>{item.totalText}</span>
          </li>
        ))}
      </ul>

      {order.adjustments.length > 0 && (
        <>
          <h2 className="mt-6 text-xl font-semibold">{t('adjustments')}</h2>
          <ul className="mt-2">
            {order.adjustments.map((a, i) => (
              <li key={i} className="flex justify-between">
                <span>
                  {a.sourceType === 'promotion'
                    ? t('promoLabel', { label: a.label })
                    : a.label}
                </span>
                <span>{a.amountText}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <dl className="mt-6 max-w-sm space-y-1">
        <div className="flex justify-between">
          <dt>{t('itemTotal')}</dt>
          <dd>{order.itemTotalText}</dd>
        </div>
        <div className="flex justify-between">
          <dt>{t('delivery')}</dt>
          <dd>{order.shipmentTotalText}</dd>
        </div>
        <div className="flex justify-between text-lg font-bold">
          <dt>{t('total')}</dt>
          <dd>{order.totalText}</dd>
        </div>
      </dl>
    </article>
  );
}
