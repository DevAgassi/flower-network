import {
  type ListingSearch,
  MAX_FILTER_OPTIONS,
  activeStoreId,
  normalizeOptions,
} from './catalog-paths';

// Pure helpers of the filter panel (STF-09): what the visitor has chosen, and
// how it is written to the URL.

export interface ListingFilters {
  /** The text as typed: it may be too short for a search. */
  q: string;
  options: string[];
  store: string | undefined;
}

/** What the panel shows for a URL; a store that is gone is not chosen. */
export function filtersOf(
  search: ListingSearch,
  stores: readonly { id: string }[],
): ListingFilters {
  return {
    q: search.q ?? '',
    options: search.options?.split(',') ?? [],
    store: activeStoreId(search.store, stores),
  };
}

/** The search params of a choice. No cursor: it belongs to the former list. */
export function searchOf(filters: ListingFilters): ListingSearch {
  const q = filters.q.trim();
  const options = normalizeOptions(filters.options);
  return {
    ...(q.length >= 2 ? { q } : {}),
    ...(options.length ? { options: options.join(',') } : {}),
    ...(filters.store ? { store: filters.store } : {}),
  };
}

/** Equal for two addresses with the same filters, whatever the page of the list. */
export function filtersKey(pathname: string, search: ListingSearch): string {
  return JSON.stringify([
    pathname,
    search.q ?? '',
    search.options ?? '',
    search.store ?? '',
  ]);
}

/** Adds or removes an option value; nothing is added above the limit of the API. */
export function toggleOption(
  options: readonly string[],
  id: string,
  chosen: boolean,
): string[] {
  const rest = options.filter((option) => option !== id);
  if (!chosen) return rest;
  return rest.length < MAX_FILTER_OPTIONS ? [...rest, id] : rest;
}
