import type { Product, Taxonomy } from './catalog.functions';

// Pure helpers of the catalog pages (STF-01): typed search params, category
// paths and the variant choice. No server or React code here.

export type Taxon = Taxonomy['taxons'][number];
export type Variant = Product['variants'][number];

/** Search params of the listing pages; the URL is their single source of truth. */
export interface ListingSearch {
  /** Search in product names, 2–100 characters. */
  q?: string;
  /** Option value ids, comma-separated, lowercase, sorted. */
  options?: string;
  /** `nextCursor` of the previous page. */
  cursor?: string;
  /** Id of a store: only products available there (STF-02). */
  store?: string;
}

export const MAX_FILTER_OPTIONS = 20;
/** Products per listing page. */
export const PAGE_SIZE = 24;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Valid, deduplicated, sorted option value ids; at most MAX_FILTER_OPTIONS. */
export function normalizeOptions(ids: readonly string[]): string[] {
  const valid = ids
    .map((id) => id.trim().toLowerCase())
    .filter((id) => UUID.test(id));
  return [...new Set(valid)].sort().slice(0, MAX_FILTER_OPTIONS);
}

/**
 * `validateSearch` of the listing pages: keeps the valid params and drops
 * the rest, so a hand-edited or stale URL still shows a page, never an error.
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
  if (typeof raw.options === 'string') {
    const options = normalizeOptions(raw.options.split(','));
    if (options.length) search.options = options.join(',');
  }
  if (typeof raw.cursor === 'string' && UUID.test(raw.cursor.toLowerCase())) {
    search.cursor = raw.cursor.toLowerCase();
  }
  if (typeof raw.store === 'string' && UUID.test(raw.store.toLowerCase())) {
    search.store = raw.store.toLowerCase();
  }
  return search;
}

/** The chosen store when it is among the active stores; a stale id is dropped. */
export function activeStoreId(
  store: string | undefined,
  stores: readonly { id: string }[],
): string | undefined {
  return stores.some((s) => s.id === store) ? store : undefined;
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

/** The taxon's ancestors and itself, top first: the breadcrumbs. */
export function taxonTrail(taxonomy: Taxonomy, path: string): Taxon[] {
  return taxonomy.taxons
    .filter((t) => path === t.path || path.startsWith(`${t.path}.`))
    .sort((a, b) => a.depth - b.depth);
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
