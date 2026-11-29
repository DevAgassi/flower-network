import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, type Permission, visibleNavItems } from './navigation';

/** The stock and procurement permissions of each role, as in apps/api/src/identity/permissions.ts. */
function permissionsOf(
  role: 'owner' | 'admin' | 'florist' | 'courier',
): Permission[] {
  switch (role) {
    case 'owner':
    case 'admin':
      return ['inventory:read', 'procurement:read', 'procurement:manage'];
    case 'florist':
      return ['inventory:read'];
    case 'courier':
      return [];
  }
}

const STOCK_SECTIONS = [
  '/stock',
  '/stock-transfers',
  '/stock-counts',
  '/write-offs',
  '/assemblies',
];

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

  it('shows Products, Categories and Options with catalog:manage', () => {
    expect(visibleNavItems(['catalog:manage']).map((item) => item.to)).toEqual([
      '/',
      '/products',
      '/taxonomies',
      '/option-types',
    ]);
  });

  it('shows Settings with settings:manage', () => {
    expect(visibleNavItems(['settings:manage']).map((item) => item.to)).toEqual(
      ['/', '/settings'],
    );
  });

  it('shows Locations with locations:manage', () => {
    expect(
      visibleNavItems(['locations:manage']).map((item) => item.to),
    ).toEqual(['/', '/locations']);
  });

  it('shows Stock, Transfers, Counts, Write-offs and Assembly with inventory:read', () => {
    expect(visibleNavItems(['inventory:read']).map((item) => item.to)).toEqual([
      '/',
      '/stock',
      '/stock-transfers',
      '/stock-counts',
      '/write-offs',
      '/assemblies',
    ]);
  });

  it('shows Goods receipts and Suppliers with procurement:read', () => {
    expect(
      visibleNavItems(['procurement:read']).map((item) => item.to),
    ).toEqual(['/', '/goods-receipts', '/suppliers']);
  });

  it('keeps the order Home, Products, Categories, Options, Locations, Stock, Transfers, Counts, Write-offs, Assembly, Goods receipts, Suppliers, Staff', () => {
    expect(
      visibleNavItems([
        'staff:read',
        'catalog:manage',
        'locations:manage',
        'inventory:read',
        'procurement:read',
      ]).map((item) => item.to),
    ).toEqual([
      '/',
      '/products',
      '/taxonomies',
      '/option-types',
      '/locations',
      '/stock',
      '/stock-transfers',
      '/stock-counts',
      '/write-offs',
      '/assemblies',
      '/goods-receipts',
      '/suppliers',
      '/staff',
    ]);
  });

  it.each([
    ['owner', [...STOCK_SECTIONS, '/goods-receipts', '/suppliers']],
    ['admin', [...STOCK_SECTIONS, '/goods-receipts', '/suppliers']],
    ['florist', STOCK_SECTIONS],
    ['courier', []],
  ] as const)(
    'gives a %s the stock and procurement sections %j',
    (role, expected) => {
      const permissions = permissionsOf(role);
      const shown = visibleNavItems(permissions)
        .map((item) => item.to)
        .filter((to) =>
          [...STOCK_SECTIONS, '/goods-receipts', '/suppliers'].includes(to),
        );
      expect(shown).toEqual(expected);
    },
  );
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
