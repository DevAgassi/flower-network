import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Taxonomy } from './catalog.functions';
import {
  PAGE_TABS,
  isListing,
  menuGroups,
  tabOf,
  topLinks,
} from './navigation';

const taxon = (id: string, path: string, parentId: string | null = null) => ({
  id,
  parentId,
  slug: path.split('.').at(-1) ?? path,
  path,
  name: id.toUpperCase(),
  description: null,
  photo: null,
  position: 0,
  depth: path.split('.').length,
});

const categories: Taxonomy = {
  id: 'categories',
  slug: 'categories',
  name: 'Categories',
  taxons: [
    taxon('f', 'flowers'),
    taxon('r', 'flowers.roses', 'f'),
    taxon('e', 'flowers.roses.ecuador', 'r'),
    taxon('g', 'greenery'),
  ],
};
const occasions: Taxonomy = {
  id: 'occasions',
  slug: 'occasions',
  name: 'Occasion',
  taxons: [taxon('l', 'love'), taxon('b', 'birthday')],
};

describe('menuGroups', () => {
  it('gives a category with children its own column', () => {
    expect(menuGroups([categories])[0]).toEqual({
      id: 'f',
      title: 'F',
      splat: 'categories/flowers',
      links: [{ id: 'r', name: 'R', splat: 'categories/flowers/roses' }],
    });
  });

  it('collects the categories without children under the name of the tree', () => {
    const groups = menuGroups([categories, occasions]);
    expect(groups.map((g) => [g.title, g.links.map((l) => l.id)])).toEqual([
      ['F', ['r']],
      ['Categories', ['g']],
      ['Occasion', ['l', 'b']],
    ]);
    expect(groups.at(-1)?.splat).toBeNull();
  });

  it('skips a tree without categories', () => {
    expect(menuGroups([{ ...occasions, taxons: [] }])).toEqual([]);
  });
});

describe('topLinks', () => {
  it('lists only the top level', () => {
    expect(topLinks(categories).map((l) => l.id)).toEqual(['f', 'g']);
  });
});

describe('tabOf', () => {
  it.each([
    ['/uk', 'home'],
    ['/uk/', 'home'],
    ['/uk/products', 'catalog'],
    ['/uk/categories/flowers', 'catalog'],
    ['/uk/p/romance', 'catalog'],
    ['/uk/stores', 'stores'],
    ['/uk/cart', 'cart'],
    ['/uk/checkout', 'cart'],
    ['/uk/account', undefined],
    ['/uk/orders/abc', undefined],
    ['/uk/delivery', undefined],
    ['/uk/delivery/', undefined],
  ])('%s → %s', (path, tab) => {
    expect(tabOf(path)).toBe(tab);
  });
});

describe('isListing', () => {
  it.each([
    ['/uk', false],
    ['/uk/products', true],
    ['/uk/categories/flowers', true],
    ['/uk/p/romance', false],
    ['/uk/cart', false],
    ['/uk/delivery', false],
  ])('%s → %s', (path, listing) => {
    expect(isListing(path)).toBe(listing);
  });
});

// A category lives at `/{locale}/{tree}/…` and a content page at
// `/{locale}/{slug}`, next to the pages: one named like a page could never be
// opened.
describe('names of the pages', () => {
  const routes = resolve(import.meta.dirname, '../routes/$locale');
  const pages = readdirSync(routes)
    // `preview.$token.tsx` is the page `preview`.
    .map((name) => name.replace(/(?:\.\$\w+)?\.tsx$/, ''))
    .filter((name) => !['$', '$page', 'index', 'route'].includes(name))
    .sort();

  it('are all known to the navigation', () => {
    expect([...PAGE_TABS.keys()].sort()).toEqual(pages);
  });

  // A content page is refused them too, by the server (`reserved_slug`): an
  // article may have any of these addresses.
  it('are refused by the API as the address of a tree', () => {
    const { components } = JSON.parse(
      readFileSync(
        resolve(import.meta.dirname, '../../../api/openapi.json'),
        'utf8',
      ),
    );
    for (const request of ['CreateTaxonomyRequest', 'UpdateTaxonomyRequest']) {
      const slug = new RegExp(
        components.schemas[request].properties.slug.pattern,
      );
      expect(slug.test('categories')).toBe(true);
      expect(pages.filter((page) => slug.test(page))).toEqual([]);
    }
  });
});
