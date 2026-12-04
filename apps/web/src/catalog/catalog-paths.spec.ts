import { describe, expect, it } from 'vitest';
import type { Taxonomy } from './catalog.functions';
import {
  type Variant,
  activeStoreId,
  categorySplat,
  childTaxons,
  findCategory,
  normalizeOptions,
  parseListingSearch,
  pickVariant,
  taxonTrail,
} from './catalog-paths';

const A = '0190a1b2-0000-7000-8000-00000000000a';
const B = '0190a1b2-0000-7000-8000-00000000000b';

const taxonomy: Taxonomy = {
  id: 't',
  slug: 'category',
  name: 'Category',
  taxons: [
    {
      id: 'f',
      parentId: null,
      slug: 'flowers',
      path: 'flowers',
      name: 'Flowers',
      position: 0,
      depth: 1,
    },
    {
      id: 'r',
      parentId: 'f',
      slug: 'roses',
      path: 'flowers.roses',
      name: 'Roses',
      position: 0,
      depth: 2,
    },
    {
      id: 'e',
      parentId: 'r',
      slug: 'ecuador',
      path: 'flowers.roses.ecuador',
      name: 'Ecuador',
      position: 0,
      depth: 3,
    },
    {
      id: 'b',
      parentId: null,
      slug: 'bouquets',
      path: 'bouquets',
      name: 'Bouquets',
      position: 1,
      depth: 1,
    },
  ],
};

describe('parseListingSearch', () => {
  it('keeps valid params', () => {
    expect(
      parseListingSearch({ q: ' rose ', options: `${B},${A}`, cursor: A }),
    ).toEqual({
      q: 'rose',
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
});

describe('activeStoreId', () => {
  it('keeps a store of the list and drops any other', () => {
    expect(activeStoreId(A, [{ id: A }, { id: B }])).toBe(A);
    expect(activeStoreId(A, [{ id: B }])).toBeUndefined();
    expect(activeStoreId(undefined, [{ id: B }])).toBeUndefined();
  });
});

describe('normalizeOptions', () => {
  it('lowercases, dedupes, sorts and caps the ids', () => {
    expect(normalizeOptions([B.toUpperCase(), A, B, 'bad'])).toEqual([A, B]);
    const many = Array.from(
      { length: 30 },
      (_, i) => `0190a1b2-0000-7000-8000-${String(i).padStart(12, '0')}`,
    );
    expect(normalizeOptions(many)).toHaveLength(20);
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
