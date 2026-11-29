import { describe, expect, it } from 'vitest';
import { accessibleLocations, canAccessLocation } from './accessible';

const locations = [
  { id: 'a', status: 'active' },
  { id: 'b', status: 'archived' },
  { id: 'c', status: 'active' },
  { id: 'd', status: 'active' },
];

describe('accessibleLocations', () => {
  it('returns every active location for "all", in the given order', () => {
    expect(accessibleLocations(locations, 'all').map((l) => l.id)).toEqual([
      'a',
      'c',
      'd',
    ]);
  });

  it('filters by the id list', () => {
    expect(accessibleLocations(locations, ['d', 'a']).map((l) => l.id)).toEqual(
      ['a', 'd'],
    );
  });

  it('drops archived locations even when listed', () => {
    expect(accessibleLocations(locations, ['b'])).toEqual([]);
  });

  it('returns nothing for an empty list', () => {
    expect(accessibleLocations(locations, [])).toEqual([]);
  });
});

describe('canAccessLocation', () => {
  it('allows every location for "all"', () => {
    expect(canAccessLocation('all', 'x')).toBe(true);
  });

  it('allows only listed locations otherwise', () => {
    expect(canAccessLocation(['a', 'b'], 'b')).toBe(true);
    expect(canAccessLocation(['a', 'b'], 'c')).toBe(false);
    expect(canAccessLocation([], 'a')).toBe(false);
  });
});
