import { usableFilters } from './usable-filters.js';

const value = (id: string, groupId: string) => ({ id, groupId });
const red = value('red', 'color');
const white = value('white', 'color');
const cm50 = value('50', 'length');
const cm60 = value('60', 'length');

const candidates = [
  { id: 'red50', price: 100n, values: [red, cm50] },
  { id: 'white60', price: 300n, values: [white, cm60] },
  { id: 'pot', price: 900n, values: [] },
];
const stores = new Map([
  ['a', ['red50', 'pot']],
  ['b', ['white60']],
  ['empty', []],
]);
const usable = (chosen: Partial<Parameters<typeof usableFilters>[1]>) => {
  const result = usableFilters(candidates, { values: [], ...chosen }, stores);
  return {
    values: result.valueIds.sort(),
    stores: result.locationIds.sort(),
  };
};

describe('usableFilters', () => {
  it('without a choice gives every value in use and every store with a product', () => {
    expect(usable({})).toEqual({
      values: ['50', '60', 'red', 'white'],
      stores: ['a', 'b'],
    });
  });

  it('keeps the other values of the chosen group, narrows the other groups', () => {
    expect(usable({ values: [red] })).toEqual({
      values: ['50', 'red', 'white'],
      stores: ['a'],
    });
  });

  it('adds up values inside a group', () => {
    expect(usable({ values: [red, white] })).toEqual({
      values: ['50', '60', 'red', 'white'],
      stores: ['a', 'b'],
    });
  });

  it('needs one variant for everything: red and 60 cm are on different ones', () => {
    // Nothing is listed; what is offered is the way out of it.
    expect(usable({ values: [red, cm60] })).toEqual({
      values: ['50', 'white'],
      stores: [],
    });
  });

  it('narrows the values to the chosen store, but not the stores', () => {
    expect(usable({ locationId: 'a' })).toEqual({
      values: ['50', 'red'],
      stores: ['a', 'b'],
    });
    expect(usable({ locationId: 'empty' })).toEqual({
      values: [],
      stores: ['a', 'b'],
    });
  });

  it('narrows the values and the stores to the price, both ends included', () => {
    expect(usable({ priceTo: 100n })).toEqual({
      values: ['50', 'red'],
      stores: ['a'],
    });
    expect(usable({ priceFrom: 300n })).toEqual({
      values: ['60', 'white'],
      stores: ['a', 'b'],
    });
    expect(usable({ priceFrom: 101n, priceTo: 299n })).toEqual({
      values: [],
      stores: [],
    });
  });

  it('gives the price range of the other filters, not of the chosen price', () => {
    const range = (chosen: Parameters<typeof usableFilters>[1]) => {
      const { priceMin, priceMax } = usableFilters(candidates, chosen, stores);
      return [priceMin, priceMax];
    };
    expect(range({ values: [] })).toEqual([100n, 900n]);
    expect(range({ values: [], priceFrom: 200n, priceTo: 400n })).toEqual([
      100n,
      900n,
    ]);
    expect(range({ values: [white] })).toEqual([300n, 300n]);
    expect(range({ values: [], locationId: 'b' })).toEqual([300n, 300n]);
    expect(range({ values: [white], locationId: 'a' })).toEqual([null, null]);
  });

  it('names the groups of the products whatever is chosen', () => {
    const groups = (...args: Parameters<typeof usableFilters>) =>
      usableFilters(...args).groupIds.sort();
    expect(groups(candidates, { values: [] }, stores)).toEqual([
      'color',
      'length',
    ]);
    expect(
      groups(
        candidates,
        { values: [red, cm60], locationId: 'empty', priceTo: 1n },
        stores,
      ),
    ).toEqual(['color', 'length']);
    expect(
      groups(
        [{ id: 'pot', price: 900n, values: [] }],
        { values: [red] },
        stores,
      ),
    ).toEqual([]);
  });

  it('offers a parent category for the products below it', () => {
    const flowers = value('flowers', 'categories');
    const roses = value('roses', 'categories');
    const tulips = value('tulips', 'categories');
    const birthday = value('birthday', 'occasions');
    const love = value('love', 'occasions');
    const offered = (chosen: (typeof roses)[]) =>
      usableFilters(
        [
          { id: 'rose', price: 1n, values: [flowers, roses, birthday, red] },
          { id: 'tulip', price: 1n, values: [flowers, tulips, love, white] },
        ],
        { values: chosen },
        new Map(),
      ).valueIds.sort();
    expect(offered([birthday])).toEqual([
      'birthday',
      'flowers',
      'love',
      'red',
      'roses',
    ]);
    expect(offered([flowers, love])).toEqual([
      'birthday',
      'flowers',
      'love',
      'tulips',
      'white',
    ]);
  });

  it('finds nothing among no products', () => {
    expect(usableFilters([], { values: [red] }, stores)).toEqual({
      groupIds: [],
      valueIds: [],
      locationIds: [],
      priceMin: null,
      priceMax: null,
    });
  });
});
