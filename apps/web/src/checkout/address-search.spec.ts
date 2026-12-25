import { describe, expect, it } from 'vitest';
import { fieldText, pinEffect, searchText } from './address-search';

const HOUSE = 'Київ, вулиця Хрещатик, 2';
const house = { address: HOUSE, precision: 'house' } as const;
const street = {
  address: 'Київ, вулиця Хрещатик',
  precision: 'street',
} as const;

describe('searchText', () => {
  it('waits for three letters', () => {
    expect(searchText(' Хр ', null)).toBeNull();
    expect(searchText(' Хре ', null)).toBe('Хре');
    expect(searchText('a'.repeat(201), null)).toBeNull();
  });

  it('does not search for a flat behind a found house', () => {
    expect(searchText(HOUSE, HOUSE)).toBeNull();
    expect(searchText(`${HOUSE}, кв. 5`, HOUSE)).toBeNull();
  });

  it('searches again for another house', () => {
    expect(searchText(`${HOUSE}2`, HOUSE)).toBe(`${HOUSE}2`);
    expect(searchText('Київ, вулиця Хрещатик, ', HOUSE)).toBe(
      'Київ, вулиця Хрещатик,',
    );
  });
});

describe('fieldText', () => {
  it('leaves the place for the house behind a street', () => {
    expect(fieldText(house)).toBe(HOUSE);
    expect(fieldText(street)).toBe('Київ, вулиця Хрещатик, ');
  });
});

describe('pinEffect', () => {
  it('fills an empty field and its own earlier text', () => {
    expect(pinEffect(' ', null, house)).toBe('fill');
    expect(pinEffect('Київ, вулиця Хрещатик, ', fieldText(street), house)).toBe(
      'fill',
    );
  });

  it('only offers to replace what the customer wrote', () => {
    expect(pinEffect('Хрещатик 4', null, house)).toBe('offer');
    expect(pinEffect('Київ, вулиця Хрещатик, 22', null, house)).toBe('offer');
    expect(pinEffect(`${HOUSE}, кв. 5`, HOUSE, house)).toBe('keep');
    expect(pinEffect('Хрещатик 4', null, street)).toBe('keep');
  });
});
