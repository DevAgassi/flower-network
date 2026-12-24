import type { ListingSearch } from './catalog-paths';

/*
 * The store the visitor shops in, remembered in the browser (STF-09). A
 * listing still shows what its URL says; the memory only writes `?store=`
 * into the links and navigations that name no store. Nothing is set on the
 * server: pages stay the same for everybody and can be cached.
 *
 * Each tab keeps its own copy, read once: a choice in another tab must not
 * change the products of this one.
 */

const STORAGE_KEY = 'flower_store';

let current: string | undefined;
let started = false;
const listeners = new Set<() => void>();

/** The store to use when a URL names none; undefined for all stores. */
export const chosenStore = () => current;

export function subscribeChosenStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function set(store: string | undefined) {
  started = true;
  if (store === current) return;
  current = store;
  for (const listener of listeners) listener();
}

/**
 * Reads the memory of the browser, once and only after hydration: earlier the
 * links would differ from the HTML of the server. A store that is gone is
 * ignored. False when the store of this tab is already known.
 */
export function startChosenStore(stores: readonly { id: string }[]): boolean {
  if (started) return false;
  let kept: string | null = null;
  try {
    kept = localStorage.getItem(STORAGE_KEY);
  } catch {
    // Storage is blocked: the choice lives as long as the tab.
  }
  set(stores.find((store) => store.id === kept)?.id);
  return true;
}

/** Remembers the choice; undefined ("all stores") forgets it. */
export function rememberStore(store: string | undefined) {
  set(store);
  try {
    if (store) localStorage.setItem(STORAGE_KEY, store);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // As above.
  }
}

/**
 * Search middleware of the listing routes: an address that names no store
 * gets the remembered one. Not with a cursor, which belongs to the list it
 * came from. Back and Forward do not pass here, so they show the old address.
 */
export function withChosenStore({
  search,
  next,
}: {
  search: ListingSearch;
  next: (search: ListingSearch) => ListingSearch;
}): ListingSearch {
  const result = next(search);
  return current && !result.store && !result.cursor
    ? { ...result, store: current }
    : result;
}
