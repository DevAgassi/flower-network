import { usableFilters } from './usable-filters.js';

const value = (id: string, optionTypeId: string) => ({ id, optionTypeId });
const red = value('red', 'color');
const white = value('white', 'color');
const cm50 = value('50', 'length');
const cm60 = value('60', 'length');

const candidates = [
  { id: 'red50', values: [red, cm50] },
  { id: 'white60', values: [white, cm60] },
  { id: 'pot', values: [] },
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
    expect(sorted(usableFilters(candidates, [], stores))).toEqual({
      options: ['50', '60', 'red', 'white'],
      stores: ['a', 'b'],
    });
  });

  it('keeps the other values of the chosen type, narrows the other types', () => {
    expect(sorted(usableFilters(candidates, [red], stores))).toEqual({
      options: ['50', 'red', 'white'],
      stores: ['a'],
    });
  });

  it('adds up values inside a type', () => {
    expect(sorted(usableFilters(candidates, [red, white], stores))).toEqual({
      options: ['50', '60', 'red', 'white'],
      stores: ['a', 'b'],
    });
  });

  it('needs one variant for everything: red and 60 cm are on different ones', () => {
    // Nothing is listed; what is offered is the way out of it.
    expect(sorted(usableFilters(candidates, [red, cm60], stores))).toEqual({
      options: ['50', 'white'],
      stores: [],
    });
  });

  it('narrows the options to the chosen store, but not the stores', () => {
    expect(sorted(usableFilters(candidates, [], stores, 'a'))).toEqual({
      options: ['50', 'red'],
      stores: ['a', 'b'],
    });
    expect(sorted(usableFilters(candidates, [], stores, 'empty'))).toEqual({
      options: [],
      stores: ['a', 'b'],
    });
  });

  it('names the option types of the products whatever is chosen', () => {
    const types = (...args: Parameters<typeof usableFilters>) =>
      usableFilters(...args).optionTypeIds.sort();
    expect(types(candidates, [], stores)).toEqual(['color', 'length']);
    expect(types(candidates, [red, cm60], stores, 'empty')).toEqual([
      'color',
      'length',
    ]);
    expect(types([{ id: 'pot', values: [] }], [red], stores)).toEqual([]);
  });

  it('finds nothing among no products', () => {
    expect(sorted(usableFilters([], [red], stores))).toEqual({
      options: [],
      stores: [],
    });
  });
});
