import type { Product, Taxonomy } from './catalog.functions';

// Pure helpers of the catalog pages (STF-01): typed search params, category
// paths and the variant choice. No server or React code here.

export type Taxon = Taxonomy['taxons'][number];
export type Variant = Product['variants'][number];

/** Search params of the listing pages; the URL is their single source of truth. */
export interface ListingSearch {
  /** Search in product names, 2–100 characters. */
  q?: string;
  /**
   * Ids of categories from the filter panel, written like `options`. The
   * category of the page is in the path, not here (STF-11).
   */
  categories?: string;
  /** Option value ids, comma-separated, lowercase, sorted. */
  options?: string;
  /** `nextCursor` of the previous page; it fits `sort` only. */
  cursor?: string;
  /** Id of a store: only products available there (STF-02). */
  store?: string;
  /** Price range in whole units of the currency, both ends included (STF-10). */
  from?: number;
  to?: number;
  /** Absent: newest first. */
  sort?: ListingSort;
}

/** Orders a visitor can choose besides "newest first", the default. */
export const LISTING_SORTS = ['price_asc', 'price_desc'] as const;
export type ListingSort = (typeof LISTING_SORTS)[number];

/** Digits of a price in the filter. */
export const MAX_PRICE_DIGITS = 7;

/** Ticks of one kind, categories or option values, that the API takes. */
export const MAX_FILTER_IDS = 20;
/** Products per listing page. */
export const PAGE_SIZE = 24;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PRICE = new RegExp(`^\\d{1,${MAX_PRICE_DIGITS}}$`);

/** The sort a value names; undefined for "newest first" and anything unknown. */
export function listingSort(value: unknown): ListingSort | undefined {
  return LISTING_SORTS.find((sort) => sort === value);
}

/**
 * A price range as the URL keeps it: whole numbers above zero, the lower one
 * first, whichever field it was typed in.
 */
export function priceRange(
  from: unknown,
  to: unknown,
): Pick<ListingSearch, 'from' | 'to'> {
  const price = (value: unknown) =>
    (typeof value === 'string' || typeof value === 'number') &&
    PRICE.test(String(value))
      ? Number(value)
      : 0;
  let [low, high] = [price(from), price(to)];
  if (low && high && low > high) [low, high] = [high, low];
  return { ...(low ? { from: low } : {}), ...(high ? { to: high } : {}) };
}

/** `<id>` in the list by age, `<price>_<id>` in a list by price. */
function fitsSort(cursor: string, sort: ListingSort | undefined): boolean {
  const [price, id] = cursor.split('_');
  return sort
    ? /^\d{1,18}$/.test(price) && UUID.test(id ?? '')
    : UUID.test(cursor);
}

/** Valid, deduplicated, sorted ids of a filter; at most MAX_FILTER_IDS. */
export function normalizeIds(ids: readonly string[]): string[] {
  const valid = ids
    .map((id) => id.trim().toLowerCase())
    .filter((id) => UUID.test(id));
  return [...new Set(valid)].sort().slice(0, MAX_FILTER_IDS);
}

/**
 * The search of a listing page: keeps the valid params and drops the rest,
 * so a hand-edited or stale URL still shows a page, never an error.
 * The router parses JSON-looking values, so `q=123` arrives as a number.
 */
export function parseListingSearch(
  raw: Record<string, unknown>,
): ListingSearch {
  const search: ListingSearch = {};
  const q =
    typeof raw.q === 'string' || typeof raw.q === 'number'
      ? String(raw.q).trim()
      : '';
  if (q.length >= 2 && q.length <= 100) search.q = q;
  for (const key of ['categories', 'options'] as const) {
    const value = raw[key];
    const ids = typeof value === 'string' ? normalizeIds(value.split(',')) : [];
    if (ids.length) search[key] = ids.join(',');
  }
  const sort = listingSort(raw.sort);
  if (
    typeof raw.cursor === 'string' &&
    fitsSort(raw.cursor.toLowerCase(), sort)
  ) {
    search.cursor = raw.cursor.toLowerCase();
  }
  if (typeof raw.store === 'string' && UUID.test(raw.store.toLowerCase())) {
    search.store = raw.store.toLowerCase();
  }
  Object.assign(search, priceRange(raw.from, raw.to));
  if (sort) search.sort = sort;
  return search;
}

const NO_SEARCH: { [Key in keyof Required<ListingSearch>]: undefined } = {
  q: undefined,
  categories: undefined,
  options: undefined,
  cursor: undefined,
  store: undefined,
  from: undefined,
  to: undefined,
  sort: undefined,
};

/**
 * `validateSearch` of the listing routes. Every key is there: the router lays
 * the result over the raw search, so a key left out would keep its bad value.
 */
export function validateListingSearch(
  raw: Record<string, unknown>,
): ListingSearch {
  return { ...NO_SEARCH, ...parseListingSearch(raw) };
}

/** True for a view of a list, not the list itself: search engines skip it. */
export function isListingView(search: Record<string, unknown>): boolean {
  return Object.keys(parseListingSearch(search)).length > 0;
}

/** The chosen store when it is among the active stores; a stale id is dropped. */
export function activeStoreId(
  store: string | undefined,
  stores: readonly { id: string }[],
): string | undefined {
  return stores.some((s) => s.id === store) ? store : undefined;
}

/**
 * The trees the filter panel offers: all but the one of the page, whose
 * subcategories the page links to anyway (STF-11).
 */
export function filterTrees(
  taxonomies: readonly Taxonomy[],
  ownId?: string,
): Taxonomy[] {
  return taxonomies.filter((tree) => tree.id !== ownId && tree.taxons.length);
}

/**
 * The chosen categories the panel can show; undefined for none. Any other id
 * (deleted, or of the tree of the page) would be a filter nobody sees.
 */
export function shownCategories(
  categories: string | undefined,
  trees: readonly Taxonomy[],
): string | undefined {
  const shown = new Set(trees.flatMap((tree) => tree.taxons.map((t) => t.id)));
  return (
    categories
      ?.split(',')
      .filter((id) => shown.has(id))
      .join(',') || undefined
  );
}

/** The splat of a category URL: `category/flowers/roses` for taxon path `flowers.roses`. */
export function categorySplat(taxonomySlug: string, path: string): string {
  return [taxonomySlug, ...path.split('.')].join('/');
}

/** The taxonomy and taxon of a category splat; null when there is none. */
export function findCategory(
  taxonomies: readonly Taxonomy[],
  splat: string,
): { taxonomy: Taxonomy; taxon: Taxon } | null {
  const [taxonomySlug, ...segments] = splat.split('/').filter(Boolean);
  if (!taxonomySlug || !segments.length) return null;
  const taxonomy = taxonomies.find((t) => t.slug === taxonomySlug);
  const path = segments.join('.');
  const taxon = taxonomy?.taxons.find((t) => t.path === path);
  return taxonomy && taxon ? { taxonomy, taxon } : null;
}

/** The page of a taxon known by its id; undefined when no tree has it. */
export function taxonPath(
  taxonomies: readonly Taxonomy[],
  id: string,
  locale: string,
): string | undefined {
  for (const { slug, taxons } of taxonomies) {
    const taxon = taxons.find((t) => t.id === id);
    if (taxon) return `/${locale}/${categorySplat(slug, taxon.path)}`;
  }
  return undefined;
}

/** Links to categories by id, in the order of the trees; one that is gone has none. */
export function taxonLinks(
  taxonomies: readonly Taxonomy[],
  ids: readonly string[],
  locale: string,
): { path: string; label: string }[] {
  return taxonomies.flatMap(({ slug, taxons }) =>
    taxons
      .filter(({ id }) => ids.includes(id))
      .map(({ name, path }) => ({
        path: `/${locale}/${categorySplat(slug, path)}`,
        label: name,
      })),
  );
}

/** The taxon's ancestors and itself, top first: the breadcrumbs. */
export function taxonTrail(taxonomy: Taxonomy, path: string): Taxon[] {
  return taxonomy.taxons
    .filter((t) => path === t.path || path.startsWith(`${t.path}.`))
    .sort((a, b) => a.depth - b.depth);
}

/** A step of the breadcrumbs; `link` is absent for the page itself. */
export interface CategoryStep {
  id: string;
  name: string;
  link?: { path: string; search?: Record<string, string> };
}

/** The breadcrumb steps down to a taxon, every one a link to its page. */
export function categorySteps(
  taxonomy: Taxonomy,
  path: string,
  locale: string,
  search?: Record<string, string>,
): Required<CategoryStep>[] {
  return taxonTrail(taxonomy, path).map((taxon) => ({
    id: taxon.id,
    name: taxon.name,
    link: {
      path: `/${locale}/${categorySplat(taxonomy.slug, taxon.path)}`,
      ...(search && { search }),
    },
  }));
}

/** Direct children of a taxon (top-level taxons for null), in tree order. */
export function childTaxons(
  taxonomy: Taxonomy,
  parentId: string | null,
): Taxon[] {
  return taxonomy.taxons.filter((t) => t.parentId === parentId);
}

/**
 * The variant to switch to when the customer picks `valueId`: among the
 * variants with that value, the one sharing most values with the current
 * choice (position order breaks ties); undefined when no variant has it.
 */
export function pickVariant(
  variants: readonly Variant[],
  current: Variant | undefined,
  valueId: string,
): Variant | undefined {
  const shared = (v: Variant) =>
    current
      ? v.optionValueIds.filter((id) => current.optionValueIds.includes(id))
          .length
      : 0;
  let best: Variant | undefined;
  for (const variant of variants) {
    if (!variant.optionValueIds.includes(valueId)) continue;
    if (!best || shared(variant) > shared(best)) best = variant;
  }
  return best;
}
