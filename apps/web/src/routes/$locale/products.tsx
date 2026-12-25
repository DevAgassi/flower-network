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
  filterTrees,
  isListingView,
  shownCategories,
  validateListingSearch,
} from '#/catalog/catalog-paths';
import {
  localeDataOf,
  localeRoute,
  siteOf,
  translatorOf,
} from '#/catalog/locale-data';
import { withChosenStore } from '#/catalog/chosen-store';
import { Breadcrumbs } from '#/components/breadcrumbs';
import { ProductListing } from '#/components/product-listing';
import { seoHead } from '#/seo/seo';
import { breadcrumbData } from '#/seo/structured-data';

/** Every visible product; the header search lands here (`?q=`). */
export const Route = createFileRoute('/$locale/products')({
  validateSearch: validateListingSearch,
  search: { middlewares: [withChosenStore] },
  loaderDeps: ({ search }) => search,
  loader: async ({ params, deps, parentMatchPromise }) => {
    const { store: chosen, categories: ticked, cursor, ...rest } = deps;
    const [stores, layout] = await Promise.all([
      getActiveStores({ data: { locale: params.locale } }),
      ticked ? parentMatchPromise : undefined,
    ]);
    // A store or a category that is gone (an old link) does not filter.
    const store = activeStoreId(chosen, stores);
    const categories = shownCategories(
      ticked,
      layout?.loaderData?.taxonomies ?? [],
    );
    const filters = { locale: params.locale, ...rest, categories, store };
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
    const site = siteOf(data);
    return seoHead(site, {
      path: '/products',
      structured: [
        breadcrumbData(
          site,
          { home: t('nav.home'), page: t('nav.catalog') },
          [],
        ),
      ],
      title: `${search.q ? t('listing.searchTitle', { q: search.q }) : t('listing.title')} · ${t('meta.title')}`,
      noindex: isListingView({ ...search }),
    });
  },
  component: AllProducts,
});

function AllProducts() {
  const t = useTranslations('listing');
  const tNav = useTranslations('nav');
  const { page, optionTypes, stores, usable } = Route.useLoaderData();
  const search = Route.useSearch();
  const { taxonomies } = localeRoute.useLoaderData();
  return (
    <div className="card-page">
      <Breadcrumbs steps={[{ id: 'catalog', name: tNav('catalog') }]} />
      <h1 className="page-title mt-3.5 mb-5 md:mt-[18px] md:mb-7">
        {search.q ? t('searchTitle', { q: search.q }) : t('title')}
      </h1>
      <ProductListing
        page={page}
        trees={filterTrees(taxonomies)}
        optionTypes={optionTypes}
        stores={stores}
        usable={usable}
        search={search}
      />
    </div>
  );
}
