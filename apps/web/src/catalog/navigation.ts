import type { Taxonomy } from './catalog.functions';
import { categorySplat, childTaxons } from './catalog-paths';

// Pure helpers of the site navigation (STF-05): the catalog menu and the tab
// bar of a phone. No server or React code here.

export interface MenuLink {
  id: string;
  name: string;
  /** Splat of the category URL (`/$locale/$`). */
  splat: string;
}

export interface MenuGroup {
  id: string;
  title: string;
  /** The category behind the title; null when the title is a whole tree. */
  splat: string | null;
  links: MenuLink[];
}

/** Top-level categories of one tree, in tree order. */
export function topLinks(taxonomy: Taxonomy): MenuLink[] {
  return linksUnder(taxonomy, null);
}

function linksUnder(taxonomy: Taxonomy, parentId: string | null): MenuLink[] {
  return childTaxons(taxonomy, parentId).map((taxon) => ({
    id: taxon.id,
    name: taxon.name,
    splat: categorySplat(taxonomy.slug, taxon.path),
  }));
}

/**
 * Columns of the open catalog menu. A top-level category with children is a
 * column of its own; the ones without children share a column named after
 * their tree ("Occasion").
 */
export function menuGroups(taxonomies: readonly Taxonomy[]): MenuGroup[] {
  return taxonomies.flatMap((taxonomy) => {
    const groups: MenuGroup[] = [];
    const single: MenuLink[] = [];
    for (const top of topLinks(taxonomy)) {
      const links = linksUnder(taxonomy, top.id);
      if (links.length) {
        groups.push({ id: top.id, title: top.name, splat: top.splat, links });
      } else {
        single.push(top);
      }
    }
    if (single.length) {
      groups.push({
        id: taxonomy.id,
        title: taxonomy.name,
        splat: null,
        links: single,
      });
    }
    return groups;
  });
}

export type SiteTab = 'home' | 'catalog' | 'stores' | 'cart';

/**
 * The storefront's own pages by their first segment after the locale, with
 * the tab each belongs to. Any other segment is a category tree when more
 * follows it (`/categories/roses`), else a content page (`/delivery`). The
 * API refuses these words as the address of both (`STOREFRONT_PAGES` in
 * storefront-pages.ts); a test keeps the three lists together.
 */
export const PAGE_TABS: ReadonlyMap<string, SiteTab | undefined> = new Map([
  ['products', 'catalog'],
  ['p', 'catalog'],
  ['stores', 'stores'],
  ['cart', 'cart'],
  ['checkout', 'cart'],
  ['account', undefined],
  ['orders', undefined],
  ['preview', undefined],
  ['blog', undefined],
  ['holidays', undefined],
  ['news', undefined],
  ['a', undefined],
  ['s', undefined],
]);

/** `/uk/categories/flowers` → `['categories', 'flowers']` */
const partsOf = (pathname: string) =>
  pathname.split('/').filter(Boolean).slice(1);

const isCategory = ([section, ...rest]: string[]) =>
  !!section && rest.length > 0 && !PAGE_TABS.has(section);

/** The tab a page belongs to; undefined for the account, order and content pages. */
export function tabOf(pathname: string): SiteTab | undefined {
  const parts = partsOf(pathname);
  if (!parts[0]) return 'home';
  return isCategory(parts) ? 'catalog' : PAGE_TABS.get(parts[0]);
}

/** A page with a list of products: all of them or those of a category. */
export function isListing(pathname: string): boolean {
  const parts = partsOf(pathname);
  return parts[0] === 'products' || isCategory(parts);
}
