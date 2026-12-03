import { createFileRoute, notFound } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { getGuestOrder } from '#/checkout/checkout.functions';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { NotFoundPage } from '#/components/not-found-page';
import { seoHead } from '#/seo/seo';

/**
 * Status page of an order: `/{locale}/orders/{token}`. The token is the
 * guest link; the page is never indexed and its `head` uses a path without
 * the token, so canonical, hreflang and og:url do not leak it.
 */
export const Route = createFileRoute('/$locale/orders/$token')({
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

function OrderStatus() {
  const t = useTranslations('order');
  const order = Route.useLoaderData();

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
        {order.slotText && (
          <div>
            <dt className="text-sm text-neutral-600">{t('slot')}</dt>
            <dd>{order.slotText}</dd>
          </div>
        )}
      </dl>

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
                <span>{a.label}</span>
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
      {order.paymentState === 'pending' && (
        <p className="mt-4 text-sm text-neutral-600">{t('payment')}</p>
      )}
    </article>
  );
}
