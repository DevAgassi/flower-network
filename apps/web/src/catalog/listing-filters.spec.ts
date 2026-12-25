import { describe, expect, it } from 'vitest';
import type { Taxonomy } from './catalog.functions';
import { MAX_FILTER_IDS, parseListingSearch } from './catalog-paths';
import {
  type ListingFilters,
  NO_FILTERS,
  chosenFilters,
  filtersKey,
  filtersOf,
  priceDigits,
  searchOf,
  toggleCategory,
  toggleId,
} from './listing-filters';

const id = (n: number) =>
  `0190a1b2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const STORE = id(900);
const FLOWERS = id(910);
const ROSES = id(911);
const ECUADOR = id(912);
const ROSEHIP = id(913);

const taxon = (taxonId: string, path: string) => ({
  id: taxonId,
  parentId: null,
  slug: path.split('.').at(-1) ?? path,
  path,
  name: path,
  description: null,
  photo: null,
  position: 0,
  depth: path.split('.').length,
});
const tree: Taxonomy = {
  id: 'tree',
  slug: 'categories',
  name: 'Categories',
  taxons: [
    taxon(FLOWERS, 'flowers'),
    taxon(ROSES, 'flowers.roses'),
    taxon(ECUADOR, 'flowers.roses.ecuador'),
    taxon(ROSEHIP, 'flowers.roses-wild'),
  ],
};
const offered = { stores: [{ id: STORE }], trees: [tree] };
const empty: ListingFilters = {
  ...NO_FILTERS,
  store: undefined,
  sort: undefined,
};

describe('chosenFilters', () => {
  it('counts every tick, a price range once, and no text too short to search', () => {
    expect(chosenFilters(empty)).toBe(0);
    expect(chosenFilters({ ...empty, q: 'r', sort: 'price_asc' })).toBe(0);
    expect(
      chosenFilters({
        ...empty,
        q: 'rose',
        categories: [FLOWERS],
        options: [id(1), id(2)],
        store: STORE,
        from: '100',
        to: '900',
      }),
    ).toBe(6);
    expect(chosenFilters({ ...empty, to: '900' })).toBe(1);
  });
});

describe('filtersOf', () => {
  it('reads the choice from the URL', () => {
    expect(
      filtersOf(
        {
          q: 'rose',
          categories: `${FLOWERS},${ROSES}`,
          options: `${id(1)},${id(2)}`,
          store: STORE,
          from: 100,
          to: 500,
          sort: 'price_asc',
        },
        offered,
      ),
    ).toEqual({
      q: 'rose',
      categories: [FLOWERS, ROSES],
      options: [id(1), id(2)],
      store: STORE,
      from: '100',
      to: '500',
      sort: 'price_asc',
    });
  });

  it('shows an empty panel without params and drops a store and a category that are gone', () => {
    expect(filtersOf({}, offered)).toEqual(empty);
    expect(filtersOf({ store: id(901), categories: id(902) }, offered)).toEqual(
      empty,
    );
  });
});

describe('priceDigits', () => {
  it.each([
    ['500', '500'],
    ['5a0', '50'],
    ['1 200', '1200'],
    ['1\u00a0200,50 ₴', '1200'],
    ['UAH 1,200.50', '1200'],
    ['1,200', '1200'],
    ['-5', '5'],
    ['123456789', '1234567'],
    ['abc', ''],
  ])('%s → %s', (text, digits) => {
    expect(priceDigits(text)).toBe(digits);
  });
});

describe('searchOf', () => {
  it('gives params the listing route accepts unchanged', () => {
    const search = searchOf({
      q: ' rose ',
      categories: [ROSES, FLOWERS],
      options: [id(2), id(1)],
      store: STORE,
      from: '100',
      to: '500',
      sort: 'price_desc',
    });
    expect(search).toEqual({
      q: 'rose',
      categories: `${FLOWERS},${ROSES}`,
      options: `${id(1)},${id(2)}`,
      store: STORE,
      from: 100,
      to: 500,
      sort: 'price_desc',
    });
    expect(parseListingSearch({ ...search })).toEqual(search);
  });

  it('leaves out a text too short to search and empty choices', () => {
    expect(searchOf({ ...empty, q: ' r ' })).toEqual({});
    expect(searchOf({ ...empty, from: '0' })).toEqual({});
  });

  it('puts the lower price first', () => {
    expect(searchOf({ ...empty, from: '500', to: '90' })).toEqual({
      from: 90,
      to: 500,
    });
  });

  it('keeps the store and the order on Reset', () => {
    const chosen = {
      ...empty,
      q: 'rose',
      categories: [ROSES],
      options: [id(1)],
      from: '5',
    };
    expect(
      searchOf({ ...chosen, store: STORE, sort: 'price_asc', ...NO_FILTERS }),
    ).toEqual({ store: STORE, sort: 'price_asc' });
  });
});

describe('filtersKey', () => {
  it('ignores the page of the list and tells categories apart', () => {
    const search = { q: 'rose', store: STORE };
    expect(filtersKey('/uk/a', { ...search, cursor: id(1) })).toBe(
      filtersKey('/uk/a', search),
    );
    expect(filtersKey('/uk/a', search)).not.toBe(filtersKey('/uk/b', search));
    const others = [
      { q: 'rose' },
      { ...search, categories: id(1) },
      { ...search, options: id(1) },
      { ...search, from: 5 },
      { ...search, to: 5 },
      { ...search, sort: 'price_asc' as const },
    ];
    const keys = [search, ...others].map((s) => filtersKey('/uk/a', s));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('toggleId', () => {
  it('adds once and removes', () => {
    expect(toggleId([id(1)], id(2), true)).toEqual([id(1), id(2)]);
    expect(toggleId([id(1)], id(1), true)).toEqual([id(1)]);
    expect(toggleId([id(1), id(2)], id(1), false)).toEqual([id(2)]);
  });

  it('adds nothing above the limit, but still removes', () => {
    const full = Array.from({ length: MAX_FILTER_IDS }, (_, n) => id(n));
    expect(toggleId(full, id(500), true)).toEqual(full);
    expect(toggleId(full, id(0), false)).toHaveLength(MAX_FILTER_IDS - 1);
  });
});

describe('toggleCategory', () => {
  it('replaces the ticks above and below, keeps the others', () => {
    const other = id(1);
    expect(toggleCategory([FLOWERS, other], tree, ECUADOR, true)).toEqual([
      other,
      ECUADOR,
    ]);
    expect(
      toggleCategory([ECUADOR, ROSEHIP, other], tree, ROSES, true),
    ).toEqual([ROSEHIP, other, ROSES]);
  });

  it('takes a tick off without touching the rest', () => {
    expect(toggleCategory([ROSES, ROSEHIP], tree, ROSES, false)).toEqual([
      ROSEHIP,
    ]);
  });
});
