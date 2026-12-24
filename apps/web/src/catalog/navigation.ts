import type { Taxonomy } from './catalog.functions';
import { categorySplat, childTaxons } from './catalog-paths';

// Pure helpers of the site navigation (STF-05): the catalog menu and the tab
// bar of a phone. No server or React code here.

export interface MenuLink {
  id: string;
  name: string;
  /** Splat of the category URL (`/$locale/c/$`). */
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

/** The tab a page belongs to; undefined for the account and order pages. */
export function tabOf(pathname: string): SiteTab | undefined {
  // `/uk/c/category/flowers` → `c`
  const section = pathname.split('/')[2] ?? '';
  switch (section) {
    case '':
      return 'home';
    case 'products':
    case 'c':
    case 'p':
      return 'catalog';
    case 'stores':
      return 'stores';
    case 'cart':
    case 'checkout':
      return 'cart';
    default:
      return undefined;
  }
}
