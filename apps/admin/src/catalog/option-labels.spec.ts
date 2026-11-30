import { describe, expect, it } from 'vitest';
import type { OptionType } from '#/server/option-types.functions';
import { variantOptionLabel } from './option-labels';

const type = (id: string, names: string[]): OptionType => ({
  id,
  name: id,
  slug: id,
  position: 0,
  translations: {},
  values: names.map((name, index) => ({
    id: `${id}-${name}`,
    optionTypeId: id,
    name,
    slug: name,
    position: index,
    translations: {},
  })),
});

const size = type('size', ['40 cm', '60 cm']);
const color = type('color', ['Red', 'White']);

describe('variantOptionLabel', () => {
  it('joins the value names in the order of the option types', () => {
    expect(variantOptionLabel(['color-Red', 'size-60 cm'], [size, color])).toBe(
      '60 cm / Red',
    );
    expect(variantOptionLabel(['color-Red', 'size-60 cm'], [color, size])).toBe(
      'Red / 60 cm',
    );
  });

  it('is empty for a variant without values', () => {
    expect(variantOptionLabel([], [size, color])).toBe('');
  });

  it('skips a type the variant has no value for', () => {
    expect(variantOptionLabel(['color-White'], [size, color])).toBe('White');
  });
});
