import { createFileRoute } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import {
  getActiveStores,
  getOptionTypes,
  getUsableFilters,
  listProducts,
} from '#/catalog/catalog.functions';
import {
  PAGE_SIZE,
  activeStoreId,
  parseListingSearch,
} from '#/catalog/catalog-paths';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { withChosenStore } from '#/catalog/chosen-store';
import { ProductListing } from '#/components/product-listing';
import { seoHead } from '#/seo/seo';

/** Every visible product; the header search lands here (`?q=`). */
export const Route = createFileRoute('/$locale/products')({
  validateSearch: parseListingSearch,
  search: { middlewares: [withChosenStore] },
  loaderDeps: ({ search }) => search,
  loader: async ({ params, deps }) => {
    const stores = await getActiveStores({ data: { locale: params.locale } });
    // A store that is gone (an old link) shows the unfiltered page.
    const { store: chosen, cursor, ...rest } = deps;
    const store = activeStoreId(chosen, stores);
    const filters = { locale: params.locale, ...rest, store };
    const [page, optionTypes, usable] = await Promise.all([
      listProducts({ data: { ...filters, limit: PAGE_SIZE, cursor } }),
      getOptionTypes({ data: { locale: params.locale } }),
      getUsableFilters({ data: filters }),
    ]);
    return { page, optionTypes, stores, usable };
  },
  head: ({ matches, match }) => {
    const data = localeDataOf(matches);
    if (!data) return {};
    const t = translatorOf(data);
    const search = match.search;
    return seoHead(siteOf(data), {
      path: '/products',
      title: `${search.q ? t('listing.searchTitle', { q: search.q }) : t('listing.title')} · ${t('meta.title')}`,
      noindex: Boolean(
        search.q || search.options || search.cursor || search.store,
      ),
    });
  },
  component: AllProducts,
});

function AllProducts() {
  const t = useTranslations('listing');
  const { page, optionTypes, stores, usable } = Route.useLoaderData();
  const search = Route.useSearch();
  return (
    <>
      <h1 className="section-title mb-6">
        {search.q ? t('searchTitle', { q: search.q }) : t('title')}
      </h1>
      <ProductListing
        page={page}
        optionTypes={optionTypes}
        stores={stores}
        usable={usable}
        search={search}
      />
    </>
  );
}
