import { Link, createFileRoute, notFound } from '@tanstack/react-router';
import {
  getActiveStores,
  getOptionTypes,
  listProducts,
} from '#/catalog/catalog.functions';
import {
  PAGE_SIZE,
  activeStoreId,
  categorySplat,
  childTaxons,
  findCategory,
  parseListingSearch,
  taxonTrail,
} from '#/catalog/catalog-paths';
import {
  localeDataOf,
  localeRoute,
  siteOf,
  translatorOf,
} from '#/catalog/locale-data';
import { ProductListing } from '#/components/product-listing';
import { NotFoundPage } from '#/components/not-found-page';
import { seoHead } from '#/seo/seo';

/**
 * A category: `/{locale}/c/{taxonomy}/{taxon path…}`, products of the taxon
 * and all its descendants. The path is resolved from the layout's trees.
 */
export const Route = createFileRoute('/$locale/c/$')({
  validateSearch: parseListingSearch,
  loaderDeps: ({ search }) => search,
  loader: async ({ params, deps, parentMatchPromise }) => {
    const layout = (await parentMatchPromise).loaderData;
    const category =
      layout && findCategory(layout.taxonomies, params._splat ?? '');
    if (!category) throw notFound();
    const stores = await getActiveStores({ data: { locale: params.locale } });
    // A store that is gone (an old link) shows the unfiltered page.
    const { store: chosen, ...rest } = deps;
    const store = activeStoreId(chosen, stores);
    const [page, optionTypes] = await Promise.all([
      listProducts({
        data: {
          locale: params.locale,
          limit: PAGE_SIZE,
          taxonId: category.taxon.id,
          ...rest,
          store,
        },
      }),
      getOptionTypes({ data: { locale: params.locale } }),
    ]);
    return { ...category, page, optionTypes, stores };
  },
  head: ({ matches, match, loaderData }) => {
    const data = localeDataOf(matches);
    if (!data || !loaderData) return {};
    const t = translatorOf(data);
    const { taxonomy, taxon } = loaderData;
    const search = match.search;
    return seoHead(siteOf(data), {
      path: `/c/${categorySplat(taxonomy.slug, taxon.path)}`,
      title: `${taxon.name} · ${t('meta.title')}`,
      noindex: Boolean(
        search.q || search.options || search.cursor || search.store,
      ),
    });
  },
  component: Category,
  notFoundComponent: NotFoundPage,
});

function Category() {
  const { taxonomy, taxon, page, optionTypes, stores } = Route.useLoaderData();
  const search = Route.useSearch();
  const { locale } = localeRoute.useLoaderData();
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
                to="/$locale/c/$"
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
      <h1 className="mt-2 mb-4 text-3xl font-bold">{taxon.name}</h1>
      {children.length > 0 && (
        <ul className="mb-6 flex flex-wrap gap-2">
          {children.map((child) => (
            <li key={child.id}>
              <Link
                to="/$locale/c/$"
                params={{
                  locale,
                  _splat: categorySplat(taxonomy.slug, child.path),
                }}
                search={{ store: search.store }}
                className="inline-block rounded-full border px-3 py-1 text-sm hover:bg-neutral-100"
              >
                {child.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <ProductListing
        page={page}
        optionTypes={optionTypes}
        stores={stores}
        search={search}
      />
    </>
  );
}
