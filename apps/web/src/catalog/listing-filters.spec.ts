import { describe, expect, it } from 'vitest';
import { MAX_FILTER_OPTIONS, parseListingSearch } from './catalog-paths';
import {
  type ListingFilters,
  NO_FILTERS,
  filtersKey,
  filtersOf,
  priceDigits,
  searchOf,
  toggleOption,
} from './listing-filters';

const id = (n: number) =>
  `0190a1b2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const STORE = id(900);
const stores = [{ id: STORE }];
const empty: ListingFilters = {
  ...NO_FILTERS,
  store: undefined,
  sort: undefined,
};

describe('filtersOf', () => {
  it('reads the choice from the URL', () => {
    expect(
      filtersOf(
        {
          q: 'rose',
          options: `${id(1)},${id(2)}`,
          store: STORE,
          from: 100,
          to: 500,
          sort: 'price_asc',
        },
        stores,
      ),
    ).toEqual({
      q: 'rose',
      options: [id(1), id(2)],
      store: STORE,
      from: '100',
      to: '500',
      sort: 'price_asc',
    });
  });

  it('shows an empty panel without params and drops a store that is gone', () => {
    expect(filtersOf({ store: id(901) }, stores)).toEqual(empty);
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
      options: [id(2), id(1)],
      store: STORE,
      from: '100',
      to: '500',
      sort: 'price_desc',
    });
    expect(search).toEqual({
      q: 'rose',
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
    const chosen = { ...empty, q: 'rose', options: [id(1)], from: '5' };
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
      { ...search, from: 5 },
      { ...search, to: 5 },
      { ...search, sort: 'price_asc' as const },
    ];
    const keys = [search, ...others].map((s) => filtersKey('/uk/a', s));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('toggleOption', () => {
  it('adds once and removes', () => {
    expect(toggleOption([id(1)], id(2), true)).toEqual([id(1), id(2)]);
    expect(toggleOption([id(1)], id(1), true)).toEqual([id(1)]);
    expect(toggleOption([id(1), id(2)], id(1), false)).toEqual([id(2)]);
  });

  it('adds nothing above the limit, but still removes', () => {
    const full = Array.from({ length: MAX_FILTER_OPTIONS }, (_, n) => id(n));
    expect(toggleOption(full, id(500), true)).toEqual(full);
    expect(toggleOption(full, id(0), false)).toHaveLength(
      MAX_FILTER_OPTIONS - 1,
    );
  });
});
