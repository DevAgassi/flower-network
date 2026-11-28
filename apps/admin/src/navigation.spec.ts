import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, visibleNavItems } from './navigation';

describe('visibleNavItems', () => {
  it('shows only items without a permission to a user with none', () => {
    expect(visibleNavItems([]).map((item) => item.to)).toEqual(['/']);
  });

  it('shows Staff with staff:read', () => {
    expect(visibleNavItems(['staff:read']).map((item) => item.to)).toEqual([
      '/',
      '/staff',
    ]);
  });

  it('shows Products and Categories with catalog:manage', () => {
    expect(visibleNavItems(['catalog:manage']).map((item) => item.to)).toEqual([
      '/',
      '/products',
      '/taxonomies',
    ]);
  });

  it('shows Locations with locations:manage', () => {
    expect(
      visibleNavItems(['locations:manage']).map((item) => item.to),
    ).toEqual(['/', '/locations']);
  });

  it('keeps the order Home, Products, Categories, Locations, Staff', () => {
    expect(
      visibleNavItems(['staff:read', 'catalog:manage', 'locations:manage']).map(
        (item) => item.to,
      ),
    ).toEqual(['/', '/products', '/taxonomies', '/locations', '/staff']);
  });
});

describe('NAV_ITEMS', () => {
  it('has a description for every section except Home', () => {
    for (const item of NAV_ITEMS) {
      expect(item.descriptionKey !== undefined).toBe(item.to !== '/');
    }
  });

  it('gives every section its own description', () => {
    const keys = NAV_ITEMS.flatMap((item) => item.descriptionKey ?? []);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
