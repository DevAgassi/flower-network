import { useQuery } from '@tanstack/react-query';
import {
  useLocation,
  useMatches,
  useNavigate,
  useRouter,
} from '@tanstack/react-router';
import { useEffect, useSyncExternalStore } from 'react';
import { getUsableFilters, type UsableFilters } from './catalog.functions';
import { activeStoreId, parseListingSearch } from './catalog-paths';
import {
  chosenStore,
  rememberStore,
  startChosenStore,
  subscribeChosenStore,
} from './chosen-store';
import { isListing } from './navigation';

type Stores = readonly { id: string }[];

/** The parts of a route match that say what a listing on the screen shows. */
interface Match {
  routeId: string;
  status: string;
  loaderData?: unknown;
}

/** The listing on the screen; undefined on other pages and for a 404. */
const listingOf = (matches: readonly Match[]) =>
  matches.find(
    (match) =>
      (match.routeId === '/$locale/products' ||
        match.routeId === '/$locale/$') &&
      match.status === 'success',
  );

/**
 * Keeps the memory and the listing together (STF-09); used once, by the
 * layout. The first page of a tab gets the remembered store when its address
 * names none; from then on the memory follows the address of the listing, so
 * Back to "all stores" is a choice as well.
 */
export function useStoreMemory(stores: Stores) {
  const router = useRouter();
  const navigate = useNavigate();
  const found = useMatches({ select: (matches) => !!listingOf(matches) });
  // The store id, '' for all stores, null when the page is not a listing.
  // From the address, not from the page: a quick Back leaves a listing
  // before its products have come.
  const listed = useLocation({
    select: ({ pathname, search }) =>
      isListing(pathname) ? storeOf(search, stores) : null,
  });

  useEffect(() => {
    const first = startChosenStore(stores);
    if (listed === null) return;
    // The address has already changed again; its own render comes here.
    if (storeOf(router.latestLocation.search, stores) !== listed) return;
    const store = chosenStore();
    if (first && store && !listed) {
      // An unknown category shows no products, so it chooses nothing.
      if (!found) return;
      const search = parseListingSearch(router.latestLocation.search);
      if (!search.cursor) {
        void navigate({
          to: '.',
          search: { ...search, store },
          replace: true,
          resetScroll: false,
        });
        return;
      }
    }
    rememberStore(listed || undefined);
    // Only a change of the choice counts, not a reload of the store list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed]);
}

const storeOf = (search: Record<string, unknown>, stores: Stores) =>
  activeStoreId(parseListingSearch(search).store, stores) ?? '';

const WIDE = '(min-width: 768px)';

function subscribeWide(listener: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

/**
 * The store select of the header: what is chosen, and which stores have
 * products. On a listing both come from the page, so the select and the
 * filter panel agree; elsewhere the choice is the remembered one and the
 * stores are checked against the whole catalog.
 */
export function useStoreChoice(locale: string, stores: Stores) {
  const location = useLocation();
  const listing = isListing(location.pathname);
  const search = parseListingSearch(location.search);
  const remembered = useSyncExternalStore(
    subscribeChosenStore,
    chosenStore,
    () => undefined,
  );
  // A phone has no select in the header, so it does not ask for the stores.
  const wide = useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
  const onPage = useMatches({
    select: (matches) =>
      (
        listingOf(matches)?.loaderData as
          { usable?: UsableFilters | null } | undefined
      )?.usable?.locations ?? null,
  });
  const { data: inCatalog } = useQuery({
    queryKey: ['usable-stores'],
    queryFn: async () =>
      (await getUsableFilters({ data: { locale } }))?.locations ?? null,
    enabled: wide && !listing,
    staleTime: 5 * 60_000,
  });
  const usable = listing ? onPage : inCatalog;

  return {
    listing,
    search,
    chosen: activeStoreId(listing ? search.store : remembered, stores),
    /** Ids of the stores worth offering; null when unknown: offer all. */
    usable: usable?.map(({ id }) => id) ?? null,
  };
}
