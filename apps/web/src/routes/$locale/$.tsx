import { Link, createFileRoute, notFound } from '@tanstack/react-router';
import {
  getActiveStores,
  getOptionTypes,
  getUsableFilters,
  listProducts,
} from '#/catalog/catalog.functions';
import {
  PAGE_SIZE,
  activeStoreId,
  categorySplat,
  childTaxons,
  filterTrees,
  findCategory,
  isListingView,
  shownCategories,
  taxonTrail,
  validateListingSearch,
} from '#/catalog/catalog-paths';
import {
  localeDataOf,
  localeRoute,
  siteOf,
  translatorOf,
} from '#/catalog/locale-data';
import { withChosenStore } from '#/catalog/chosen-store';
import { ProductListing } from '#/components/product-listing';
import { NotFoundPage } from '#/components/not-found-page';
import { seoHead } from '#/seo/seo';

/**
 * A category: `/{locale}/{taxonomy}/{taxon path…}`, products of the taxon
 * and all its descendants. The path is resolved from the layout's trees; a
 * page of its own (`/cart`) wins, and no tree can take its name.
 */
export const Route = createFileRoute('/$locale/$')({
  validateSearch: validateListingSearch,
  search: { middlewares: [withChosenStore] },
  loaderDeps: ({ search }) => search,
  loader: async ({ params, deps, parentMatchPromise }) => {
    const layout = (await parentMatchPromise).loaderData;
    const category =
      layout && findCategory(layout.taxonomies, params._splat ?? '');
    if (!category) throw notFound();
    const stores = await getActiveStores({ data: { locale: params.locale } });
    // A store or a category that is gone (an old link) does not filter.
    const { store: chosen, categories: ticked, cursor, ...rest } = deps;
    const filters = {
      locale: params.locale,
      taxonId: category.taxon.id,
      ...rest,
      categories: shownCategories(
        ticked,
        filterTrees(layout.taxonomies, category.taxonomy.id),
      ),
      store: activeStoreId(chosen, stores),
    };
    const [page, optionTypes, usable] = await Promise.all([
      listProducts({ data: { ...filters, limit: PAGE_SIZE, cursor } }),
      getOptionTypes({ data: { locale: params.locale } }),
      getUsableFilters({ data: filters }),
    ]);
    return { ...category, page, optionTypes, stores, usable };
  },
  head: ({ matches, match, loaderData }) => {
    const data = localeDataOf(matches);
    if (!data || !loaderData) return {};
    const t = translatorOf(data);
    const { taxonomy, taxon } = loaderData;
    return seoHead(siteOf(data), {
      path: `/${categorySplat(taxonomy.slug, taxon.path)}`,
      title: `${taxon.name} · ${t('meta.title')}`,
      noindex: isListingView({ ...match.search }),
    });
  },
  component: Category,
  notFoundComponent: NotFoundPage,
});

function Category() {
  const { taxonomy, taxon, page, optionTypes, stores, usable } =
    Route.useLoaderData();
  const search = Route.useSearch();
  const { locale, taxonomies } = localeRoute.useLoaderData();
  const trail = taxonTrail(taxonomy, taxon.path);
  const children = childTaxons(taxonomy, taxon.id);

  return (
    <>
      <nav aria-label={taxonomy.name} className="text-sm text-neutral-600">
        <ol className="flex flex-wrap gap-1">
          <li>{taxonomy.name}</li>
          {trail.map((step) => (
            <li key={step.id}>
              {'/ '}
              <Link
                to="/$locale/$"
                params={{
                  locale,
                  _splat: categorySplat(taxonomy.slug, step.path),
                }}
                search={{ store: search.store }}
                className="hover:underline"
              >
                {step.name}
              </Link>
            </li>
          ))}
        </ol>
      </nav>
      <h1 className="section-title mt-2 mb-4">{taxon.name}</h1>
      {children.length > 0 && (
        <ul className="mb-6 flex flex-wrap gap-2">
          {children.map((child) => (
            <li key={child.id}>
              <Link
                to="/$locale/$"
                params={{
                  locale,
                  _splat: categorySplat(taxonomy.slug, child.path),
                }}
                search={{ store: search.store }}
                className="flex min-h-11 items-center rounded-full bg-white px-3.5 text-[15px] shadow-sm"
              >
                {child.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <ProductListing
        page={page}
        trees={filterTrees(taxonomies, taxonomy.id)}
        optionTypes={optionTypes}
        stores={stores}
        usable={usable}
        search={search}
      />
    </>
  );
}
