import { usableFilters } from './usable-filters.js';

const value = (id: string, optionTypeId: string) => ({ id, optionTypeId });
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
const sorted = (result: ReturnType<typeof usableFilters>) => ({
  options: [...result.optionValueIds].sort(),
  stores: [...result.locationIds].sort(),
});

describe('usableFilters', () => {
  it('without a choice gives every value in use and every store with a product', () => {
    expect(sorted(usableFilters(candidates, { options: [] }, stores))).toEqual({
      options: ['50', '60', 'red', 'white'],
      stores: ['a', 'b'],
    });
  });

  it('keeps the other values of the chosen type, narrows the other types', () => {
    expect(
      sorted(usableFilters(candidates, { options: [red] }, stores)),
    ).toEqual({
      options: ['50', 'red', 'white'],
      stores: ['a'],
    });
  });

  it('adds up values inside a type', () => {
    expect(
      sorted(usableFilters(candidates, { options: [red, white] }, stores)),
    ).toEqual({
      options: ['50', '60', 'red', 'white'],
      stores: ['a', 'b'],
    });
  });

  it('needs one variant for everything: red and 60 cm are on different ones', () => {
    // Nothing is listed; what is offered is the way out of it.
    expect(
      sorted(usableFilters(candidates, { options: [red, cm60] }, stores)),
    ).toEqual({
      options: ['50', 'white'],
      stores: [],
    });
  });

  it('narrows the options to the chosen store, but not the stores', () => {
    expect(
      sorted(
        usableFilters(candidates, { options: [], locationId: 'a' }, stores),
      ),
    ).toEqual({
      options: ['50', 'red'],
      stores: ['a', 'b'],
    });
    expect(
      sorted(
        usableFilters(candidates, { options: [], locationId: 'empty' }, stores),
      ),
    ).toEqual({
      options: [],
      stores: ['a', 'b'],
    });
  });

  it('narrows the options and the stores to the price, both ends included', () => {
    const priced = (priceFrom?: bigint, priceTo?: bigint) =>
      sorted(
        usableFilters(candidates, { options: [], priceFrom, priceTo }, stores),
      );
    expect(priced(undefined, 100n)).toEqual({
      options: ['50', 'red'],
      stores: ['a'],
    });
    expect(priced(300n)).toEqual({
      options: ['60', 'white'],
      stores: ['a', 'b'],
    });
    expect(priced(101n, 299n)).toEqual({ options: [], stores: [] });
  });

  it('gives the price range of the other filters, not of the chosen price', () => {
    const range = (chosen: Parameters<typeof usableFilters>[1]) => {
      const { priceMin, priceMax } = usableFilters(candidates, chosen, stores);
      return [priceMin, priceMax];
    };
    expect(range({ options: [] })).toEqual([100n, 900n]);
    expect(range({ options: [], priceFrom: 200n, priceTo: 400n })).toEqual([
      100n,
      900n,
    ]);
    expect(range({ options: [white] })).toEqual([300n, 300n]);
    expect(range({ options: [], locationId: 'b' })).toEqual([300n, 300n]);
    expect(range({ options: [white], locationId: 'a' })).toEqual([null, null]);
  });

  it('names the option types of the products whatever is chosen', () => {
    const types = (...args: Parameters<typeof usableFilters>) =>
      usableFilters(...args).optionTypeIds.sort();
    expect(types(candidates, { options: [] }, stores)).toEqual([
      'color',
      'length',
    ]);
    expect(
      types(
        candidates,
        { options: [red, cm60], locationId: 'empty', priceTo: 1n },
        stores,
      ),
    ).toEqual(['color', 'length']);
    expect(
      types(
        [{ id: 'pot', price: 900n, values: [] }],
        { options: [red] },
        stores,
      ),
    ).toEqual([]);
  });

  it('finds nothing among no products', () => {
    expect(usableFilters([], { options: [red] }, stores)).toEqual({
      optionTypeIds: [],
      optionValueIds: [],
      locationIds: [],
      priceMin: null,
      priceMax: null,
    });
  });
});
