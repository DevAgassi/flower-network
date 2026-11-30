import { createFileRoute } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { getOptionTypes, listProducts } from '#/catalog/catalog.functions';
import { PAGE_SIZE, parseListingSearch } from '#/catalog/catalog-paths';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { ProductListing } from '#/components/product-listing';
import { seoHead } from '#/seo/seo';

/** Every visible product; the header search lands here (`?q=`). */
export const Route = createFileRoute('/$locale/products')({
  validateSearch: parseListingSearch,
  loaderDeps: ({ search }) => search,
  loader: async ({ params, deps }) => {
    const [page, optionTypes] = await Promise.all([
      listProducts({
        data: { locale: params.locale, limit: PAGE_SIZE, ...deps },
      }),
      getOptionTypes({ data: { locale: params.locale } }),
    ]);
    return { page, optionTypes };
  },
  head: ({ matches, match }) => {
    const data = localeDataOf(matches);
    if (!data) return {};
    const t = translatorOf(data);
    const search = match.search;
    return seoHead(siteOf(data), {
      path: '/products',
      title: `${search.q ? t('listing.searchTitle', { q: search.q }) : t('listing.title')} · ${t('meta.title')}`,
      noindex: Boolean(search.q || search.options || search.cursor),
    });
  },
  component: AllProducts,
});

function AllProducts() {
  const t = useTranslations('listing');
  const { page, optionTypes } = Route.useLoaderData();
  const search = Route.useSearch();
  return (
    <>
      <h1 className="mb-6 text-3xl font-bold">
        {search.q ? t('searchTitle', { q: search.q }) : t('title')}
      </h1>
      <ProductListing page={page} optionTypes={optionTypes} search={search} />
    </>
  );
}
