import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDocsFolder } from './docs/folder';
import { createLibrary } from './docs/library';
import {
  NAV_ITEMS,
  type Permission,
  sectionOf,
  visibleNavItems,
} from './navigation';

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
    expect(visibleNavItems([]).map((item) => item.to)).toEqual(['/', '/docs']);
  });

  it('shows the dashboard with analytics:read, right after Home', () => {
    expect(visibleNavItems(['analytics:read']).map((item) => item.to)).toEqual([
      '/',
      '/analytics',
      '/docs',
    ]);
  });

  it('shows Staff with staff:read', () => {
    expect(visibleNavItems(['staff:read']).map((item) => item.to)).toEqual([
      '/',
      '/staff',
      '/docs',
    ]);
  });

  it('shows Products, Categories and Options with catalog:manage', () => {
    expect(visibleNavItems(['catalog:manage']).map((item) => item.to)).toEqual([
      '/',
      '/products',
      '/taxonomies',
      '/option-types',
      '/docs',
    ]);
  });

  it('shows Settings with settings:manage', () => {
    expect(visibleNavItems(['settings:manage']).map((item) => item.to)).toEqual(
      ['/', '/settings', '/docs'],
    );
  });

  it('shows Monitoring with monitoring:read', () => {
    expect(visibleNavItems(['monitoring:read']).map((item) => item.to)).toEqual(
      ['/', '/monitoring', '/docs'],
    );
  });

  it('shows POS with pos:sell', () => {
    expect(visibleNavItems(['pos:sell']).map((item) => item.to)).toEqual([
      '/',
      '/pos',
      '/docs',
    ]);
  });

  it('shows Shifts with pos:shifts, right after POS', () => {
    expect(visibleNavItems(['pos:shifts']).map((item) => item.to)).toEqual([
      '/',
      '/pos/shifts',
      '/docs',
    ]);
    expect(
      visibleNavItems(['pos:sell', 'pos:shifts']).map((item) => item.to),
    ).toEqual(['/', '/pos', '/pos/shifts', '/docs']);
  });

  it('shows Orders, Returns and Refunds with orders:read', () => {
    expect(visibleNavItems(['orders:read']).map((item) => item.to)).toEqual([
      '/',
      '/orders',
      '/returns',
      '/refunds',
      '/docs',
    ]);
  });

  it('shows Promotions with promotions:manage', () => {
    expect(
      visibleNavItems(['promotions:manage']).map((item) => item.to),
    ).toEqual(['/', '/promotions', '/docs']);
  });

  it('shows Pages, Articles, News and Holidays with content:manage', () => {
    expect(visibleNavItems(['content:manage']).map((item) => item.to)).toEqual([
      '/',
      '/pages',
      '/articles',
      '/news',
      '/holidays',
      '/docs',
    ]);
  });

  it('shows Locations with locations:manage', () => {
    expect(
      visibleNavItems(['locations:manage']).map((item) => item.to),
    ).toEqual(['/', '/locations', '/docs']);
  });

  it('shows Stock, Transfers, Counts, Write-offs and Assembly with inventory:read', () => {
    expect(visibleNavItems(['inventory:read']).map((item) => item.to)).toEqual([
      '/',
      '/stock',
      '/stock-transfers',
      '/stock-counts',
      '/write-offs',
      '/assemblies',
      '/docs',
    ]);
  });

  it('shows Goods receipts and Suppliers with procurement:read', () => {
    expect(
      visibleNavItems(['procurement:read']).map((item) => item.to),
    ).toEqual(['/', '/goods-receipts', '/suppliers', '/docs']);
  });

  it('keeps the order Home, POS, Products, Categories, Options, Locations, Stock, Transfers, Counts, Write-offs, Assembly, Goods receipts, Suppliers, Staff, Documentation', () => {
    expect(
      visibleNavItems([
        'pos:sell',
        'staff:read',
        'catalog:manage',
        'locations:manage',
        'inventory:read',
        'procurement:read',
      ]).map((item) => item.to),
    ).toEqual([
      '/',
      '/pos',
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
      '/docs',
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

describe('sectionOf', () => {
  it('finds the section of a page and of its sub-pages', () => {
    expect(sectionOf('/goods-receipts')?.to).toBe('/goods-receipts');
    expect(sectionOf('/goods-receipts/new')?.to).toBe('/goods-receipts');
    expect(sectionOf('/stock-transfers/0190a1b2')?.to).toBe('/stock-transfers');
    expect(sectionOf('/stock')?.to).toBe('/stock');
  });

  it('prefers the longest match: Shifts is not POS', () => {
    expect(sectionOf('/pos')?.to).toBe('/pos');
    expect(sectionOf('/pos/shifts')?.to).toBe('/pos/shifts');
    expect(sectionOf('/pos/shifts/0190a1b2')?.to).toBe('/pos/shifts');
  });

  it('does not mistake a longer name for a section', () => {
    expect(sectionOf('/stockpile')).toBeUndefined();
  });

  it('has no section for Home and unknown URLs', () => {
    expect(sectionOf('/')).toBeUndefined();
    expect(sectionOf('/nowhere')).toBeUndefined();
  });
});

describe('guides of the sections', () => {
  const library = createLibrary(
    readDocsFolder(join(import.meta.dirname, '../../../docs')),
  );

  it('point to existing guides', () => {
    for (const item of NAV_ITEMS) {
      if (!item.guide) continue;
      expect(library.byPath.get(item.guide)?.kind, item.to).toBe('guide');
    }
  });

  it('give every section except Home a guide', () => {
    for (const item of NAV_ITEMS) {
      expect(item.guide !== undefined, item.to).toBe(item.to !== '/');
    }
  });
});
