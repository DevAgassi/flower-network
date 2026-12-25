import { createFileRoute, notFound, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { type ReactNode, useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';
import { paymentReturnPath, safeRedirectUrl } from '#/checkout/checkout-logic';
import { getGuestOrder, startPayment } from '#/checkout/checkout.functions';
import { OrderProgress } from '#/checkout/order-progress';
import { paymentMatters, paymentTone } from '#/checkout/order-steps';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { buttonClass } from '#/components/button-class';
import { NotFoundPage } from '#/components/not-found-page';
import { OrderLines } from '#/components/order-lines';
import { StateBadge } from '#/components/state-badge';
import { Totals } from '#/components/totals';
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

/** One column of cards; on a narrow screen the cards of both make one list. */
const columnClass = 'contents xl:flex xl:min-w-0 xl:flex-col xl:gap-3.5';
const cardClass = 'white-card flex flex-col gap-4';

function OrderStatus() {
  const t = useTranslations('order');
  const order = Route.useLoaderData();
  const { token, locale } = Route.useParams();
  const { payment } = Route.useSearch();
  const router = useRouter();
  const pay = useServerFn(startPayment);
  /** The provider a payment is being started with; empty for the only one. */
  const [paying, setPaying] = useState<string | null>(null);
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
    if (paying !== null) return;
    setPaying(provider ?? '');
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
      setPaying(null);
    }
  }

  // The default provider first; the only one needs no name.
  const payButtons =
    providers.length > 1
      ? providers.map((name) => ({
          provider: name,
          text: t('payWith', { provider: providerLabel(name) }),
        }))
      : [{ provider: undefined, text: t('payNow') }];

  return (
    <article className="card-page">
      <h1 className="page-title">{t('title')}</h1>
      <p className="mt-1.5 text-stone">
        {t('number', { number: order.number })}
      </p>
      <div className="mt-[18px] flex flex-col gap-3.5 md:mt-6 xl:grid xl:grid-cols-[minmax(0,1fr)_400px] xl:items-start xl:gap-6">
        <div className={columnClass}>
          <section className={cardClass}>
            <h2 className="card-title">{t('state')}</h2>
            <OrderProgress steps={order.steps} />
          </section>

          <section className={cardClass}>
            <h2 className="card-title">{t('receiving')}</h2>
            <dl className="grid gap-x-6 gap-y-4 md:grid-cols-2">
              <Fact name={t('method')}>{t(`methods.${order.method}`)}</Fact>
              {order.slotText && <Fact name={t('slot')}>{order.slotText}</Fact>}
              {order.store && (
                <Fact name={t('store')}>
                  {order.store.name}
                  <span className="block text-sm text-stone">
                    {order.store.address}
                  </span>
                </Fact>
              )}
              {order.pickupByText && (
                <Fact name={t('pickupBy')}>{order.pickupByText}</Fact>
              )}
            </dl>
          </section>

          <section className={cardClass}>
            <h2 className="card-title">{t('items')}</h2>
            <OrderLines lines={order.items} />
          </section>
        </div>

        <div className={columnClass}>
          <section
            className={`${cardClass} ${order.awaitingPayment ? 'max-xl:order-first' : ''}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <h2 className="card-title">{t('paymentState')}</h2>
              {paymentMatters(order) && (
                <StateBadge tone={paymentTone(order.paymentState)}>
                  {t(`paymentStates.${order.paymentState}`)}
                </StateBadge>
              )}
            </div>
            {order.awaitingPayment ? (
              <>
                {(payFailed || order.paymentState === 'failed') && (
                  <p role="alert" className="text-sm text-berry">
                    {t('paymentFailed')}
                  </p>
                )}
                {order.paymentDeadlineText && (
                  <p>
                    {t.rich('payBy', {
                      date: order.paymentDeadlineText,
                      b: (text) => (
                        <strong className="font-semibold">{text}</strong>
                      ),
                    })}
                  </p>
                )}
                {confirming && (
                  <p role="status" className="font-medium">
                    {confirmTimedOut
                      ? t('confirmingPaymentSlow')
                      : t('confirmingPayment')}
                  </p>
                )}
                {payButtons.map(({ provider, text }, i) => (
                  <button
                    key={provider ?? ''}
                    type="button"
                    onClick={() => void payNow(provider)}
                    disabled={paying !== null}
                    className={
                      i === 0
                        ? `${buttonClass.buy} h-[54px]`
                        : `${buttonClass.soft} h-11`
                    }
                  >
                    {paying === (provider ?? '') ? t('paying') : text}
                  </button>
                ))}
              </>
            ) : (
              <p className="text-[15px] text-stone">
                {t(`paymentMethods.${order.paymentMethod}`)}
              </p>
            )}
          </section>

          <section className={cardClass}>
            <h2 className="card-title">{t('summary')}</h2>
            <Totals
              rows={[
                {
                  id: 'items',
                  label: t('itemTotal'),
                  value: order.itemTotalText,
                },
                ...order.adjustments.map((a, i) => ({
                  id: `adjustment-${i}`,
                  label:
                    a.sourceType === 'promotion'
                      ? t('promoLabel', { label: a.label })
                      : a.label,
                  value: a.amountText,
                  discount: a.discount,
                })),
                {
                  id: 'delivery',
                  label: t('delivery'),
                  value: order.shipmentTotalText ?? t('free'),
                },
              ]}
              label={t('total')}
              total={order.totalText}
            />
          </section>
        </div>
      </div>
    </article>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-stone">{name}</dt>
      <dd className="mt-0.5 break-words">{children}</dd>
    </div>
  );
}
