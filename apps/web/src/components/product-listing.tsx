import { Link } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import type {
  OptionType,
  ProductPage,
  StoreOption,
  Taxonomy,
  UsableFilters,
} from '#/catalog/catalog.functions';
import type { ListingSearch } from '#/catalog/catalog-paths';
import { useListingFilters } from '#/catalog/use-listing-filters';
import { ListingFilters } from './listing-filters';
import { ListingSort } from './listing-sort';
import { ProductGrid } from './product-card';

interface ProductListingProps {
  page: ProductPage;
  /** Category trees to filter by (`filterTrees`). */
  trees: Taxonomy[];
  optionTypes: OptionType[];
  stores: StoreOption[];
  /** Values worth offering; null when unknown. */
  usable: UsableFilters | null;
  search: ListingSearch;
}

/**
 * Filters, products and paging of a listing page. Every control only changes
 * the URL search params; the route loader reads them (docs/modules/platform/api-contract.md).
 */
export function ProductListing({
  page,
  trees,
  optionTypes,
  stores,
  usable,
  search,
}: ProductListingProps) {
  const t = useTranslations('listing');
  const state = useListingFilters(search, { stores, trees });

  return (
    <div className="grid items-start gap-5 md:grid-cols-[15.5rem_minmax(0,1fr)] md:gap-8">
      <ListingFilters
        state={state}
        trees={trees}
        optionTypes={optionTypes}
        stores={stores}
        usable={usable}
      />
      <div className="min-w-0">
        <ListingSort state={state} />
        <section
          aria-busy={state.pending}
          className={`transition-opacity ${state.pending ? 'opacity-50 delay-150' : ''}`}
        >
          <p role="status" className="sr-only">
            {state.pending ? null : t('shown', { count: page.items.length })}
          </p>
          <ProductGrid products={page.items} />
          <nav className="mt-8 flex gap-4" aria-label={t('paging')}>
            {search.cursor && (
              <Link
                to="."
                search={{ ...search, cursor: undefined }}
                className="underline"
              >
                {t('first')}
              </Link>
            )}
            {page.nextCursor && (
              <Link
                to="."
                search={{ ...search, cursor: page.nextCursor }}
                className="underline"
              >
                {t('next')}
              </Link>
            )}
          </nav>
        </section>
      </div>
    </div>
  );
}
