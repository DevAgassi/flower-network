import {
  assertValidCombination,
  collidesWithout,
  combinationKey,
} from './option-combination.js';

const v = (id: string, optionTypeId: string) => ({ id, optionTypeId });

describe('combinationKey', () => {
  it('ignores the order of the values', () => {
    expect(combinationKey(['b', 'a'])).toBe(combinationKey(['a', 'b']));
    expect(combinationKey(['a'])).not.toBe(combinationKey(['a', 'b']));
  });
});

describe('assertValidCombination', () => {
  const types = ['length', 'color'];

  it('accepts one value of each type', () => {
    const found = [v('60', 'length'), v('red', 'color')];

    expect(() =>
      assertValidCombination(types, ['60', 'red'], found),
    ).not.toThrow();
  });

  it('rejects unknown or repeated ids', () => {
    expect(() =>
      assertValidCombination(types, ['60', 'x'], [v('60', 'length')]),
    ).toThrow('Unknown option value');
    expect(() =>
      assertValidCombination(types, ['60', '60'], [v('60', 'length')]),
    ).toThrow('Unknown option value');
  });

  it('rejects a value of a type the product does not use', () => {
    expect(() =>
      assertValidCombination(
        types,
        ['60', 's'],
        [v('60', 'length'), v('s', 'size')],
      ),
    ).toThrow('does not use');
  });

  it('rejects two values of one type', () => {
    expect(() =>
      assertValidCombination(
        types,
        ['60', '70'],
        [v('60', 'length'), v('70', 'length')],
      ),
    ).toThrow('One value per option type');
  });

  it('rejects a missing type', () => {
    expect(() =>
      assertValidCombination(types, ['60'], [v('60', 'length')]),
    ).toThrow('every option type');
    expect(() => assertValidCombination(types, [], [])).toThrow(
      'every option type',
    );
  });
});

describe('collidesWithout', () => {
  const a = { values: [v('60', 'length'), v('red', 'color')] };
  const b = { values: [v('60', 'length'), v('white', 'color')] };

  it('detects variants that become equal', () => {
    expect(collidesWithout([a, b], new Set(['color']))).toBe(true);
  });

  it('passes when the remaining sets differ', () => {
    expect(collidesWithout([a, b], new Set(['length']))).toBe(false);
    expect(collidesWithout([a], new Set(['color']))).toBe(false);
  });
});
