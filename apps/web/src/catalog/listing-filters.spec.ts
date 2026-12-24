import { describe, expect, it } from 'vitest';
import { MAX_FILTER_OPTIONS, parseListingSearch } from './catalog-paths';
import {
  filtersKey,
  filtersOf,
  searchOf,
  toggleOption,
} from './listing-filters';

const id = (n: number) =>
  `0190a1b2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const STORE = id(900);
const stores = [{ id: STORE }];

describe('filtersOf', () => {
  it('reads the choice from the URL', () => {
    expect(
      filtersOf({ q: 'rose', options: `${id(1)},${id(2)}`, store: STORE }, [
        ...stores,
      ]),
    ).toEqual({ q: 'rose', options: [id(1), id(2)], store: STORE });
  });

  it('shows an empty panel without params and drops a store that is gone', () => {
    expect(filtersOf({ store: id(901) }, stores)).toEqual({
      q: '',
      options: [],
      store: undefined,
    });
  });
});

describe('searchOf', () => {
  it('gives params the listing route accepts unchanged', () => {
    const search = searchOf({
      q: ' rose ',
      options: [id(2), id(1)],
      store: STORE,
    });
    expect(search).toEqual({
      q: 'rose',
      options: `${id(1)},${id(2)}`,
      store: STORE,
    });
    expect(parseListingSearch({ ...search })).toEqual(search);
  });

  it('leaves out a text too short to search and empty choices', () => {
    expect(searchOf({ q: ' r ', options: [], store: undefined })).toEqual({});
  });
});

describe('filtersKey', () => {
  it('ignores the page of the list and tells categories apart', () => {
    const search = { q: 'rose', store: STORE };
    expect(filtersKey('/uk/a', { ...search, cursor: id(1) })).toBe(
      filtersKey('/uk/a', search),
    );
    expect(filtersKey('/uk/a', search)).not.toBe(filtersKey('/uk/b', search));
    expect(filtersKey('/uk/a', { q: 'rose' })).not.toBe(
      filtersKey('/uk/a', search),
    );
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
