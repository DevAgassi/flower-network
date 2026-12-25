import { createFileRoute } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import {
  localeDataOf,
  localeRoute,
  siteOf,
  translatorOf,
} from '#/catalog/locale-data';
import { StoreList } from '#/components/store-list';
import { seoHead } from '#/seo/seo';
import { storesData } from '#/seo/structured-data';

/** Shops of the network: address, phone, hours and the way to their products. */
export const Route = createFileRoute('/$locale/stores')({
  head: ({ matches }) => {
    const data = localeDataOf(matches);
    if (!data) return {};
    const t = translatorOf(data);
    const site = siteOf(data);
    return seoHead(site, {
      path: '/stores',
      title: `${t('stores.title')} · ${t('meta.title')}`,
      description: t('stores.lead'),
      structured: storesData(site, data.stores, data.country),
    });
  },
  component: Stores,
});

function Stores() {
  const t = useTranslations('stores');
  const { locale, stores } = localeRoute.useLoaderData();
  return (
    <>
      <h1 className="section-title">{t('title')}</h1>
      <p className="mt-3.5 max-w-xl text-stone">{t('lead')}</p>
      {stores.length === 0 ? (
        <p className="mt-6">{t('empty')}</p>
      ) : (
        <StoreList stores={stores} locale={locale} heading="h2" />
      )}
    </>
  );
}
