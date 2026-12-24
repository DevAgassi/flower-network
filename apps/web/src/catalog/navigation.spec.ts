import { describe, expect, it } from 'vitest';
import type { Taxonomy } from './catalog.functions';
import { menuGroups, tabOf, topLinks } from './navigation';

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
    ['/uk/c/categories/flowers', 'catalog'],
    ['/uk/p/romance', 'catalog'],
    ['/uk/stores', 'stores'],
    ['/uk/cart', 'cart'],
    ['/uk/checkout', 'cart'],
    ['/uk/account', undefined],
    ['/uk/orders/abc', undefined],
  ])('%s → %s', (path, tab) => {
    expect(tabOf(path)).toBe(tab);
  });
});
