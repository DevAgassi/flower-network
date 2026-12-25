import type { Taxonomy } from './catalog.functions';
import {
  type ListingSearch,
  type ListingSort,
  MAX_FILTER_IDS,
  MAX_PRICE_DIGITS,
  activeStoreId,
  normalizeIds,
  priceRange,
  shownCategories,
} from './catalog-paths';

// Pure helpers of the filter panel (STF-09): what the visitor has chosen, and
// how it is written to the URL.

export interface ListingFilters {
  /** The text as typed: it may be too short for a search. */
  q: string;
  /** Ids of categories, not of the one the page belongs to. */
  categories: string[];
  options: string[];
  store: string | undefined;
  /** Digits as typed; `from` may still be above `to`. */
  from: string;
  to: string;
  sort: ListingSort | undefined;
}

/** What the panel can show as chosen; anything else in a URL is dropped. */
export interface Offered {
  stores: readonly { id: string }[];
  /** Category trees of the panel (`filterTrees`). */
  trees: readonly Taxonomy[];
}

/** What Reset takes back: not the store and not the order. */
export const NO_FILTERS = {
  q: '',
  categories: [],
  options: [],
  from: '',
  to: '',
};

/** What the panel shows for a URL; a store or a category that is gone is not chosen. */
export function filtersOf(
  search: ListingSearch,
  { stores, trees }: Offered,
): ListingFilters {
  return {
    q: search.q ?? '',
    categories: shownCategories(search.categories, trees)?.split(',') ?? [],
    options: search.options?.split(',') ?? [],
    store: activeStoreId(search.store, stores),
    from: String(search.from ?? ''),
    to: String(search.to ?? ''),
    sort: search.sort,
  };
}

/** How many filters work: a price range is one, a text too short for a search is none. */
export function chosenFilters(filters: ListingFilters): number {
  const { q, categories, options, store, from, to } = searchOf(filters);
  return (
    (categories?.split(',').length ?? 0) +
    (options?.split(',').length ?? 0) +
    [q, store, from ?? to].filter(Boolean).length
  );
}

/** The digits of a typed or pasted price, without its cents: `1 200,50` is 1200. */
export function priceDigits(text: string): string {
  return text
    .replace(/[.,]\d{1,2}\D*$/, '')
    .replace(/\D/g, '')
    .slice(0, MAX_PRICE_DIGITS);
}

/** The search params of a choice. No cursor: it belongs to the former list. */
export function searchOf(filters: ListingFilters): ListingSearch {
  const q = filters.q.trim();
  const categories = normalizeIds(filters.categories);
  const options = normalizeIds(filters.options);
  return {
    ...(q.length >= 2 ? { q } : {}),
    ...(categories.length ? { categories: categories.join(',') } : {}),
    ...(options.length ? { options: options.join(',') } : {}),
    ...(filters.store ? { store: filters.store } : {}),
    ...priceRange(filters.from, filters.to),
    ...(filters.sort ? { sort: filters.sort } : {}),
  };
}

/** Equal for two addresses with the same filters, whatever the page of the list. */
export function filtersKey(pathname: string, search: ListingSearch): string {
  return JSON.stringify([
    pathname,
    search.q ?? '',
    search.categories ?? '',
    search.options ?? '',
    search.store ?? '',
    search.from ?? '',
    search.to ?? '',
    search.sort ?? '',
  ]);
}

/** Adds or removes an id; nothing is added above the limit of the API. */
export function toggleId(
  ids: readonly string[],
  id: string,
  chosen: boolean,
): string[] {
  const rest = ids.filter((other) => other !== id);
  if (!chosen) return rest;
  return rest.length < MAX_FILTER_IDS ? [...rest, id] : rest;
}

/**
 * Adds or removes a category of the tree. A new tick replaces the ticks above
 * and below it: "flowers or roses" is just flowers, so one of the two would
 * seem not to work.
 */
export function toggleCategory(
  categories: readonly string[],
  tree: Taxonomy,
  id: string,
  chosen: boolean,
): string[] {
  const path = tree.taxons.find((taxon) => taxon.id === id)?.path;
  if (!chosen || !path) return toggleId(categories, id, chosen);
  const related = new Set(
    tree.taxons
      .filter(
        (taxon) =>
          path.startsWith(`${taxon.path}.`) ||
          taxon.path.startsWith(`${path}.`),
      )
      .map((taxon) => taxon.id),
  );
  return toggleId(
    categories.filter((other) => !related.has(other)),
    id,
    true,
  );
}
