import { Link, createFileRoute } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import {
  localeDataOf,
  localeRoute,
  siteOf,
  translatorOf,
} from '#/catalog/locale-data';
import { buttonClass } from '#/components/button-class';
import { PinIcon } from '#/components/icons';
import { StoreHours } from '#/components/store-hours';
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
        <ul className="mt-5 grid gap-2.5 md:gap-3.5 lg:grid-cols-2">
          {stores.map((store) => (
            <li
              key={store.id}
              className="flex min-w-0 items-center gap-3.5 rounded-card bg-white px-4 py-3.5 shadow-md md:px-5 md:py-[18px]"
            >
              <span className="flex size-11 flex-none items-center justify-center rounded-full bg-rose-tint text-rose">
                <PinIcon />
              </span>
              <div className="min-w-0 flex-1 text-[15px] text-stone">
                <h2 className="text-[17px] leading-[1.3] font-semibold text-ink">
                  {store.name}
                </h2>
                <p className="mt-0.5">{store.address}</p>
                {store.phone && (
                  <p className="mt-0.5">
                    <a href={`tel:${store.phone}`}>{store.phone}</a>
                  </p>
                )}
                <StoreHours
                  hours={store.hours}
                  className="mt-0.5 block text-sm"
                />
              </div>
              <Link
                to="/$locale/products"
                params={{ locale }}
                search={{ store: store.id }}
                aria-label={t('chooseLabel', { name: store.name })}
                className={`${buttonClass.plain} h-11 flex-none`}
              >
                {t('choose')}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
