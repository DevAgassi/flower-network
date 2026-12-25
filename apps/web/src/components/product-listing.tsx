import { Link } from '@tanstack/react-router';
import { useRef } from 'react';
import { useTranslations } from 'use-intl';
import type {
  OptionType,
  ProductPage,
  StoreOption,
  Taxonomy,
  UsableFilters,
} from '#/catalog/catalog.functions';
import type { ListingSearch } from '#/catalog/catalog-paths';
import {
  type ListingFilters as Filters,
  NO_FILTERS,
  chosenFilters,
  filtersOf,
} from '#/catalog/listing-filters';
import { localeRoute } from '#/catalog/locale-data';
import { useListingFilters } from '#/catalog/use-listing-filters';
import { buttonClass } from './button-class';
import { FilterIcon } from './icons';
import { ListingChips } from './listing-chips';
import { type FilterPanel, ListingFilters } from './listing-filters';
import { ListingSort } from './listing-sort';
import { ProductCard } from './product-card';

interface ProductListingProps {
  page: ProductPage;
  /** Category trees to filter by (`filterTrees`). */
  trees: Taxonomy[];
  optionTypes: OptionType[];
  stores: StoreOption[];
  /** Values worth offering; null when unknown. */
  usable: UsableFilters | null;
  search: ListingSearch;
  /** The list of a category, not of all products. */
  inCategory?: boolean;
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
  inCategory = false,
}: ProductListingProps) {
  const t = useTranslations('listing');
  const state = useListingFilters(search, { stores, trees });
  const panel = useRef<FilterPanel>(null);
  const results = useRef<HTMLElement>(null);
  const chosen = chosenFilters(state.filters);
  const toResults = () => results.current?.focus({ preventScroll: true });

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[268px_minmax(0,1fr)]">
      <ListingFilters
        ref={panel}
        state={state}
        trees={trees}
        optionTypes={optionTypes}
        stores={stores}
        usable={usable}
      />
      <section
        ref={results}
        tabIndex={-1}
        aria-label={t('results')}
        aria-busy={state.pending}
        className="min-w-0 outline-none"
      >
        <div className="mb-3.5 grid grid-cols-2 items-center gap-x-2.5 gap-y-3.5 *:min-w-0 lg:grid-cols-[minmax(0,1fr)_auto]">
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => panel.current?.open()}
            className={`${buttonClass.plain} h-11 gap-2 lg:hidden`}
          >
            <FilterIcon />
            {chosen ? t('filtersChosen', { count: chosen }) : t('filters')}
          </button>
          {/* On a phone right above the products, after the chosen filters. */}
          <p
            role="status"
            className="text-sm text-stone max-lg:order-last max-lg:col-span-2 lg:text-[15px]"
          >
            {state.pending
              ? null
              : usable
                ? t('count', { count: usable.total })
                : t('shown', { count: page.items.length })}
          </p>
          <ListingSort state={state} />
          <div className="col-span-2 empty:hidden">
            <ListingChips
              search={search}
              state={state}
              trees={trees}
              optionTypes={optionTypes}
              stores={stores}
              usable={usable}
              onRemoved={toResults}
            />
          </div>
        </div>
        <div
          className={`transition-opacity ${state.pending ? 'opacity-50 delay-150' : ''}`}
        >
          {page.items.length ? (
            <ul className="grid grid-cols-2 gap-3.5 md:grid-cols-[repeat(auto-fill,minmax(200px,1fr))]">
              {page.items.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </ul>
          ) : (
            <NothingFound
              applied={filtersOf(search, { stores, trees })}
              inCategory={inCategory}
              onReset={(change) => {
                state.choose(change);
                toResults();
              }}
            />
          )}
          <Paging page={page} search={search} />
        </div>
      </section>
    </div>
  );
}

function Paging({
  page,
  search,
}: {
  page: ProductPage;
  search: ListingSearch;
}) {
  const t = useTranslations('listing');
  if (!search.cursor && !page.nextCursor) return null;
  const className = `${buttonClass.plain} h-11 md:min-w-60`;
  return (
    <nav
      aria-label={t('paging')}
      className="mt-6 flex flex-col justify-center gap-2.5 md:mt-8 md:flex-row"
    >
      {search.cursor && (
        <Link
          to="."
          search={{ ...search, cursor: undefined }}
          className={className}
        >
          {t('first')}
        </Link>
      )}
      {page.nextCursor && (
        <Link
          to="."
          search={{ ...search, cursor: page.nextCursor }}
          className={className}
        >
          {t('next')}
        </Link>
      )}
    </nav>
  );
}

/** An empty list says why and leads out of it. */
function NothingFound({
  applied,
  inCategory,
  onReset,
}: {
  /** The filters of this very list. */
  applied: Filters;
  inCategory: boolean;
  onReset: (change: Partial<Filters>) => void;
}) {
  const t = useTranslations('listing.nothing');
  const { locale } = localeRoute.useLoaderData();
  // The store is not a filter to reset while another one may be the reason.
  const filtered = chosenFilters({ ...applied, store: undefined }) > 0;
  const reason = filtered ? 'filters' : applied.store ? 'store' : 'empty';
  const action = `${buttonClass.soft} h-11`;
  return (
    <div className="white-card flex flex-col items-center gap-3.5 px-6 py-10 text-center md:py-18">
      <h2 className="card-title md:text-[26px]">{t(`${reason}.title`)}</h2>
      <p className="max-w-[420px] text-stone">{t(`${reason}.text`)}</p>
      {reason === 'empty' ? (
        inCategory && (
          <Link to="/$locale/products" params={{ locale }} className={action}>
            {t('empty.action')}
          </Link>
        )
      ) : (
        <button
          type="button"
          onClick={() => onReset(filtered ? NO_FILTERS : { store: undefined })}
          className={action}
        >
          {t(`${reason}.action`)}
        </button>
      )}
    </div>
  );
}
