import { describe, expect, it } from 'vitest';
import type { Taxonomy } from './catalog.functions';
import {
  type Variant,
  activeStoreId,
  categorySplat,
  childTaxons,
  filterTrees,
  findCategory,
  isListingView,
  normalizeIds,
  parseListingSearch,
  pickVariant,
  shownCategories,
  taxonTrail,
  validateListingSearch,
} from './catalog-paths';

const A = '0190a1b2-0000-7000-8000-00000000000a';
const B = '0190a1b2-0000-7000-8000-00000000000b';

const taxon = (
  id: string,
  path: string,
  name: string,
  parentId: string | null = null,
  position = 0,
) => ({
  id,
  parentId,
  slug: path.split('.').at(-1) ?? path,
  path,
  name,
  description: null,
  photo: null,
  position,
  depth: path.split('.').length,
});

const taxonomy: Taxonomy = {
  id: 't',
  slug: 'category',
  name: 'Category',
  taxons: [
    taxon('f', 'flowers', 'Flowers'),
    taxon('r', 'flowers.roses', 'Roses', 'f'),
    taxon('e', 'flowers.roses.ecuador', 'Ecuador', 'r'),
    taxon('b', 'bouquets', 'Bouquets', null, 1),
  ],
};

describe('parseListingSearch', () => {
  it('keeps valid params', () => {
    expect(
      parseListingSearch({
        q: ' rose ',
        categories: `${B.toUpperCase()},nope,${A}`,
        options: `${B},${A}`,
        cursor: A,
      }),
    ).toEqual({
      q: 'rose',
      categories: `${A},${B}`,
      options: `${A},${B}`,
      cursor: A,
    });
  });

  it('drops invalid values instead of failing', () => {
    expect(
      parseListingSearch({ q: 'a', options: 'nope,,', cursor: 'x' }),
    ).toEqual({});
    expect(parseListingSearch({ q: ['rose'], options: 5 })).toEqual({});
  });

  it('keeps a store lowercase and drops an invalid one', () => {
    expect(parseListingSearch({ store: A.toUpperCase() })).toEqual({
      store: A,
    });
    expect(parseListingSearch({ store: 'nope' })).toEqual({});
    expect(parseListingSearch({ store: 5 })).toEqual({});
  });

  it('accepts a query the router parsed as a number', () => {
    expect(parseListingSearch({ q: 123 })).toEqual({ q: '123' });
  });

  it('keeps a price range of whole numbers, the lower one first', () => {
    expect(parseListingSearch({ from: 100, to: '500' })).toEqual({
      from: 100,
      to: 500,
    });
    expect(parseListingSearch({ from: 500, to: 100 })).toEqual({
      from: 100,
      to: 500,
    });
    expect(parseListingSearch({ to: 9_999_999 })).toEqual({ to: 9_999_999 });
    for (const bad of [0, -5, 1.5, 10_000_000, 1e21, 'x', '', null, [5]]) {
      expect(parseListingSearch({ from: bad, to: bad })).toEqual({});
    }
  });

  it('keeps a known sort and a cursor of that sort only', () => {
    const byPrice = `300_${A}`;
    expect(parseListingSearch({ sort: 'price_asc', cursor: byPrice })).toEqual({
      sort: 'price_asc',
      cursor: byPrice,
    });
    expect(parseListingSearch({ sort: 'price_asc', cursor: A })).toEqual({
      sort: 'price_asc',
    });
    expect(parseListingSearch({ cursor: byPrice })).toEqual({});
    expect(parseListingSearch({ sort: 'newest', cursor: A })).toEqual({
      cursor: A,
    });
    expect(
      parseListingSearch({ sort: 'price_desc', cursor: `x_${A}` }),
    ).toEqual({ sort: 'price_desc' });
  });
});

describe('validateListingSearch', () => {
  it('covers every bad value when the router lays it over the raw search', () => {
    const raw = {
      q: 'a',
      categories: 'nope',
      options: 'nope',
      cursor: 'x',
      store: 'nope',
      from: 'abc',
      to: -1,
      sort: 'cheap',
    };
    expect({ ...raw, ...validateListingSearch(raw) }).toEqual({});
    expect({ ...raw, ...validateListingSearch({ ...raw, to: 5 }) }).toEqual({
      to: 5,
    });
  });
});

describe('isListingView', () => {
  it('is false for the list itself, whatever else is in the address', () => {
    expect(isListingView({})).toBe(false);
    expect(isListingView({ utm_source: 'mail', from: 0 })).toBe(false);
    expect(isListingView({ sort: 'price_asc' })).toBe(true);
    expect(isListingView({ to: 500 })).toBe(true);
    expect(isListingView({ store: A })).toBe(true);
  });
});

describe('activeStoreId', () => {
  it('keeps a store of the list and drops any other', () => {
    expect(activeStoreId(A, [{ id: A }, { id: B }])).toBe(A);
    expect(activeStoreId(A, [{ id: B }])).toBeUndefined();
    expect(activeStoreId(undefined, [{ id: B }])).toBeUndefined();
  });
});

describe('filterTrees and shownCategories', () => {
  const occasions: Taxonomy = {
    id: 'o',
    slug: 'occasions',
    name: 'Occasion',
    taxons: [taxon('love', 'love', 'Love')],
  };
  const empty: Taxonomy = { ...occasions, id: 'empty', taxons: [] };

  it('offers every tree but an empty one and the one of the page', () => {
    const ids = (own?: string) =>
      filterTrees([taxonomy, occasions, empty], own).map((tree) => tree.id);
    expect(ids()).toEqual(['t', 'o']);
    expect(ids('t')).toEqual(['o']);
  });

  it('drops a category that is gone or of another tree', () => {
    expect(shownCategories('love,r,gone', [taxonomy, occasions])).toBe(
      'love,r',
    );
    expect(shownCategories('love,r', [occasions])).toBe('love');
    expect(shownCategories('gone', [occasions])).toBeUndefined();
    expect(shownCategories(undefined, [occasions])).toBeUndefined();
  });
});

describe('normalizeIds', () => {
  it('lowercases, dedupes, sorts and caps the ids', () => {
    expect(normalizeIds([B.toUpperCase(), A, B, 'bad'])).toEqual([A, B]);
    const many = Array.from(
      { length: 30 },
      (_, i) => `0190a1b2-0000-7000-8000-${String(i).padStart(12, '0')}`,
    );
    expect(normalizeIds(many)).toHaveLength(20);
  });
});

describe('categories', () => {
  it('turns a taxon path into a URL splat and back', () => {
    const splat = categorySplat('category', 'flowers.roses');
    expect(splat).toBe('category/flowers/roses');
    expect(findCategory([taxonomy], splat)?.taxon.id).toBe('r');
  });

  it('finds nothing for an unknown taxonomy, path or a bare taxonomy', () => {
    expect(findCategory([taxonomy], 'occasion/flowers')).toBeNull();
    expect(findCategory([taxonomy], 'category/tulips')).toBeNull();
    expect(findCategory([taxonomy], 'category')).toBeNull();
  });

  it('builds the breadcrumbs top first and lists direct children', () => {
    expect(
      taxonTrail(taxonomy, 'flowers.roses.ecuador').map((t) => t.id),
    ).toEqual(['f', 'r', 'e']);
    expect(childTaxons(taxonomy, null).map((t) => t.id)).toEqual(['f', 'b']);
    expect(childTaxons(taxonomy, 'f').map((t) => t.id)).toEqual(['r']);
  });
});

describe('pickVariant', () => {
  const v = (id: string, optionValueIds: string[]): Variant => ({
    id,
    sku: id,
    kitType: 'none',
    optionValueIds,
    price: '100',
    priceText: '1.00',
    components: [],
  });
  const variants = [
    v('red-50', ['red', '50']),
    v('red-60', ['red', '60']),
    v('white-60', ['white', '60']),
  ];

  it('keeps the other choices when it can', () => {
    expect(pickVariant(variants, variants[1], 'white')?.id).toBe('white-60');
    expect(pickVariant(variants, variants[2], 'red')?.id).toBe('red-60');
  });

  it('falls back to the first variant with the value', () => {
    expect(pickVariant(variants, variants[0], 'white')?.id).toBe('white-60');
    expect(pickVariant(variants, undefined, '60')?.id).toBe('red-60');
  });

  it('returns undefined for a value no variant has', () => {
    expect(pickVariant(variants, variants[0], 'blue')).toBeUndefined();
  });
});
