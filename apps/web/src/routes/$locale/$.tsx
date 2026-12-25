import { createFileRoute, notFound } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import {
  type Taxonomy,
  getActiveStores,
  getOptionTypes,
  getUsableFilters,
  listProducts,
} from '#/catalog/catalog.functions';
import {
  type CategoryStep,
  PAGE_SIZE,
  type Taxon,
  activeStoreId,
  categorySplat,
  categorySteps,
  childTaxons,
  filterTrees,
  findCategory,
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
import { buttonClass } from '#/components/button-class';
import { NotFoundPage } from '#/components/not-found-page';
import { ProductListing } from '#/components/product-listing';
import { ArticlesAbout } from '#/content/article-cards';
import { getArticlesAbout } from '#/content/articles.functions';
import { SectionLink } from '#/sections/section-parts';
import { seoHead } from '#/seo/seo';
import { breadcrumbData } from '#/seo/structured-data';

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
    const [page, optionTypes, usable, articles] = await Promise.all([
      listProducts({ data: { ...filters, limit: PAGE_SIZE, cursor } }),
      getOptionTypes({ data: { locale: params.locale } }),
      getUsableFilters({ data: filters }),
      // Filters are for choosing, not for reading.
      isListingView({ ...deps })
        ? []
        : getArticlesAbout({
            data: { locale: params.locale, taxonId: category.taxon.id },
          }),
    ]);
    return { ...category, page, optionTypes, stores, usable, articles };
  },
  head: ({ matches, match, loaderData }) => {
    const data = localeDataOf(matches);
    if (!data || !loaderData) return {};
    const t = translatorOf(data);
    const { taxonomy, taxon } = loaderData;
    const site = siteOf(data);
    return seoHead(site, {
      structured: [
        breadcrumbData(
          site,
          { home: t('nav.home') },
          trailOf(loaderData, data.locale, t('nav.catalog')),
        ),
      ],
      path: `/${categorySplat(taxonomy.slug, taxon.path)}`,
      title: `${taxon.name} · ${t('meta.title')}`,
      noindex: isListingView({ ...match.search }),
    });
  },
  component: Category,
  notFoundComponent: NotFoundPage,
});

/** The breadcrumb steps of a category: the catalog, its parents, itself. */
function trailOf(
  { taxonomy, taxon }: { taxonomy: Taxonomy; taxon: Taxon },
  locale: string,
  catalog: string,
  search?: Record<string, string>,
): CategoryStep[] {
  return [
    {
      id: 'catalog',
      name: catalog,
      link: { path: `/${locale}/products`, search },
    },
    ...categorySteps(taxonomy, taxon.path, locale, search).map((step) =>
      step.id === taxon.id ? { id: step.id, name: step.name } : step,
    ),
  ];
}

function Category() {
  const t = useTranslations('listing');
  const tNav = useTranslations('nav');
  const { taxonomy, taxon, page, optionTypes, stores, usable, articles } =
    Route.useLoaderData();
  const search = Route.useSearch();
  const { locale, taxonomies } = localeRoute.useLoaderData();
  const children = childTaxons(taxonomy, taxon.id);
  const pathOf = (step: { path: string }) =>
    `/${locale}/${categorySplat(taxonomy.slug, step.path)}`;
  // Only the store goes with the visitor to another list.
  const store = search.store ? { store: search.store } : undefined;

  return (
    <div className="card-page">
      <Breadcrumbs
        steps={trailOf({ taxonomy, taxon }, locale, tNav('catalog'), store)}
      />
      <h1 className="page-title mt-3.5 mb-3.5 md:mt-[18px] md:mb-[18px]">
        {taxon.name}
      </h1>
      {children.length > 0 && (
        <nav aria-label={t('subcategories')} className="mb-3.5 md:mb-6">
          <ul className="swipe-row -mx-4 gap-2 px-4 py-1 md:mx-0 md:flex-wrap md:px-0">
            {children.map((child) => (
              <li key={child.id} className="flex-none">
                <SectionLink
                  link={{ path: pathOf(child), search: store }}
                  className={`${buttonClass.plain} h-11`}
                >
                  {child.name}
                </SectionLink>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <ProductListing
        inCategory
        page={page}
        trees={filterTrees(taxonomies, taxonomy.id)}
        optionTypes={optionTypes}
        stores={stores}
        usable={usable}
        search={search}
      />
      {articles.length > 0 && (
        <div className="mt-14 md:mt-24">
          <ArticlesAbout articles={articles} />
        </div>
      )}
    </div>
  );
}
