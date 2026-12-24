import {
  useMatch,
  useNavigate,
  useRouter,
  useRouterState,
} from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { type ListingSearch, parseListingSearch } from './catalog-paths';
import { rememberStore } from './chosen-store';
import {
  type ListingFilters,
  filtersKey,
  filtersOf,
  searchOf,
} from './listing-filters';

/** Pause after the last letter before the text is searched. */
const TYPING_PAUSE_MS = 400;

const trimSlash = (path: string) => path.replace(/\/+$/, '');

/**
 * The state of the filter panel (STF-09). The URL is the source of truth, but
 * it changes only when a navigation starts and the products come later still,
 * so the panel keeps its own copy: quick choices build on each other. The copy
 * is replaced when the URL changes from outside (Back, the header, Reset).
 */
export function useListingFilters(
  search: ListingSearch,
  stores: readonly { id: string }[],
) {
  const navigate = useNavigate();
  const router = useRouter();
  const pathname = trimSlash(
    useMatch({ strict: false, select: (match) => match.pathname }),
  );
  // Where the router is heading: ahead of `search` while products load, and
  // another page altogether while the visitor leaves the listing.
  const location = useRouterState({ select: (state) => state.location });
  const here = trimSlash(location.pathname) === pathname;
  const target = here ? parseListingSearch(location.search) : null;
  const targetKey = target && filtersKey(pathname, target);

  const [filters, setFilters] = useState(() => filtersOf(search, stores));
  const latest = useRef(filters);
  const applied = useRef(targetKey);
  const typed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  function show(next: ListingFilters) {
    latest.current = next;
    setFilters(next);
  }

  function apply(text: boolean) {
    clearTimeout(timer.current);
    // The visitor is already leaving: do not call them back.
    if (trimSlash(router.latestLocation.pathname) !== pathname) return;
    const next = searchOf(latest.current);
    const key = filtersKey(pathname, next);
    if (key === applied.current) return;
    applied.current = key;
    void navigate({
      to: '.',
      search: next,
      // One text is one step of Back, not a step per pause.
      replace: text && typed.current,
      resetScroll: false,
    });
    typed.current = text;
  }

  useEffect(() => {
    if (!target || targetKey === applied.current) return;
    clearTimeout(timer.current);
    applied.current = targetKey;
    typed.current = false;
    show(filtersOf(target, stores));
    // The key stands for `target`, a new object on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return {
    filters,
    /** The products on the page are not the chosen ones yet. */
    pending:
      target !== null &&
      (targetKey !== filtersKey(pathname, parseListingSearch({ ...search })) ||
        target.cursor !== search.cursor),
    /** Applies a tick, a store or a cleared field at once. */
    choose(change: Partial<ListingFilters>) {
      // First: "all stores" must not get the former store back.
      if ('store' in change) rememberStore(change.store);
      show({ ...latest.current, ...change });
      apply(false);
    },
    /** Applies the text after a pause. */
    type(q: string) {
      show({ ...latest.current, q });
      clearTimeout(timer.current);
      if (q) timer.current = setTimeout(() => apply(true), TYPING_PAUSE_MS);
      else apply(true);
    },
    /** Applies the text now (Enter). */
    submit: () => apply(true),
  };
}
