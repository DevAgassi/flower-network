import { groupByOptionType } from './storefront.service.js';

describe('groupByOptionType', () => {
  it('groups values by type in the order the types first appear', () => {
    expect(
      groupByOptionType([
        { id: 'red', optionTypeId: 'color' },
        { id: '60', optionTypeId: 'length' },
        { id: 'white', optionTypeId: 'color' },
      ]),
    ).toEqual([['red', 'white'], ['60']]);
  });

  it('returns no groups for no values', () => {
    expect(groupByOptionType([])).toEqual([]);
  });
});
