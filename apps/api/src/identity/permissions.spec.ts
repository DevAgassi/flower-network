import type { AuthenticatedUser } from './authenticated-user.js';
import { assertLocationAccess, canAccessLocation } from './location-scope.js';
import {
  canManageRole,
  isLocationScoped,
  PERMISSIONS,
  permissionsOf,
} from './permissions.js';

describe('permission matrix', () => {
  it('gives the owner every permission', () => {
    expect(permissionsOf('owner')).toEqual(PERMISSIONS);
  });

  it('gives network settings to the owner only', () => {
    expect(permissionsOf('owner')).toContain('settings:manage');
    for (const role of ['admin', 'florist', 'courier'] as const) {
      expect(permissionsOf(role)).not.toContain('settings:manage');
    }
  });

  it('gives monitoring to the owner only', () => {
    expect(permissionsOf('owner')).toContain('monitoring:read');
    for (const role of ['admin', 'florist', 'courier'] as const) {
      expect(permissionsOf(role)).not.toContain('monitoring:read');
    }
  });

  it('lets owner and admin read and manage staff, florist and courier not', () => {
    for (const permission of ['staff:read', 'staff:manage'] as const) {
      expect(permissionsOf('owner')).toContain(permission);
      expect(permissionsOf('admin')).toContain(permission);
      expect(permissionsOf('florist')).not.toContain(permission);
      expect(permissionsOf('courier')).not.toContain(permission);
    }
  });

  it('lets owner and admin refund payments, florist and courier not', () => {
    expect(permissionsOf('owner')).toContain('payments:refund');
    expect(permissionsOf('admin')).toContain('payments:refund');
    expect(permissionsOf('florist')).not.toContain('payments:refund');
    expect(permissionsOf('courier')).not.toContain('payments:refund');
  });

  it('lets owner and admin discount without a limit, florist and courier not', () => {
    expect(permissionsOf('owner')).toContain('pos:discount_any');
    expect(permissionsOf('admin')).toContain('pos:discount_any');
    expect(permissionsOf('florist')).not.toContain('pos:discount_any');
    expect(permissionsOf('courier')).not.toContain('pos:discount_any');
  });

  it('lets owner, admin and florist read fiscal documents, courier not', () => {
    expect(permissionsOf('owner')).toContain('fiscal:read');
    expect(permissionsOf('admin')).toContain('fiscal:read');
    expect(permissionsOf('florist')).toContain('fiscal:read');
    expect(permissionsOf('courier')).not.toContain('fiscal:read');
  });

  it('lets owner and admin read analytics, florist and courier not', () => {
    expect(permissionsOf('owner')).toContain('analytics:read');
    expect(permissionsOf('admin')).toContain('analytics:read');
    expect(permissionsOf('florist')).not.toContain('analytics:read');
    expect(permissionsOf('courier')).not.toContain('analytics:read');
  });

  it('lets owner and admin read customers, florist and courier not', () => {
    expect(permissionsOf('owner')).toContain('customers:read');
    expect(permissionsOf('admin')).toContain('customers:read');
    expect(permissionsOf('florist')).not.toContain('customers:read');
    expect(permissionsOf('courier')).not.toContain('customers:read');
  });

  it('lets owner and admin edit documentation, florist and courier not', () => {
    expect(permissionsOf('owner')).toContain('docs:edit');
    expect(permissionsOf('admin')).toContain('docs:edit');
    expect(permissionsOf('florist')).not.toContain('docs:edit');
    expect(permissionsOf('courier')).not.toContain('docs:edit');
  });

  it('lets owner and admin manage content pages, florist and courier not', () => {
    expect(permissionsOf('owner')).toContain('content:manage');
    expect(permissionsOf('admin')).toContain('content:manage');
    expect(permissionsOf('florist')).not.toContain('content:manage');
    expect(permissionsOf('courier')).not.toContain('content:manage');
  });

  it('lets owner, admin and florist read stock, courier not', () => {
    expect(permissionsOf('owner')).toContain('inventory:read');
    expect(permissionsOf('admin')).toContain('inventory:read');
    expect(permissionsOf('florist')).toContain('inventory:read');
    expect(permissionsOf('courier')).not.toContain('inventory:read');
  });

  it('shows costs to owner and admin, not florist or courier', () => {
    expect(permissionsOf('owner')).toContain('inventory:costs');
    expect(permissionsOf('admin')).toContain('inventory:costs');
    expect(permissionsOf('florist')).not.toContain('inventory:costs');
    expect(permissionsOf('courier')).not.toContain('inventory:costs');
  });

  it('lets owner, admin and florist write off stock, courier not', () => {
    expect(permissionsOf('owner')).toContain('inventory:write_off');
    expect(permissionsOf('admin')).toContain('inventory:write_off');
    expect(permissionsOf('florist')).toContain('inventory:write_off');
    expect(permissionsOf('courier')).not.toContain('inventory:write_off');
  });

  it('lets owner, admin and florist assemble bouquets, courier not', () => {
    expect(permissionsOf('owner')).toContain('inventory:assemble');
    expect(permissionsOf('admin')).toContain('inventory:assemble');
    expect(permissionsOf('florist')).toContain('inventory:assemble');
    expect(permissionsOf('courier')).not.toContain('inventory:assemble');
  });

  it('lets owner, admin and florist count stock, courier not', () => {
    expect(permissionsOf('owner')).toContain('inventory:count');
    expect(permissionsOf('admin')).toContain('inventory:count');
    expect(permissionsOf('florist')).toContain('inventory:count');
    expect(permissionsOf('courier')).not.toContain('inventory:count');
  });

  it('lets owner, admin and florist take returns, courier not', () => {
    expect(permissionsOf('owner')).toContain('orders:return');
    expect(permissionsOf('admin')).toContain('orders:return');
    expect(permissionsOf('florist')).toContain('orders:return');
    expect(permissionsOf('courier')).not.toContain('orders:return');
  });

  it('lets owner, admin and florist transfer stock, courier not', () => {
    expect(permissionsOf('owner')).toContain('inventory:transfer');
    expect(permissionsOf('admin')).toContain('inventory:transfer');
    expect(permissionsOf('florist')).toContain('inventory:transfer');
    expect(permissionsOf('courier')).not.toContain('inventory:transfer');
  });

  it('lets only owner and admin close a transfer', () => {
    expect(permissionsOf('owner')).toContain('inventory:transfer_close');
    expect(permissionsOf('admin')).toContain('inventory:transfer_close');
    expect(permissionsOf('florist')).not.toContain('inventory:transfer_close');
    expect(permissionsOf('courier')).not.toContain('inventory:transfer_close');
  });

  it('lets an admin manage only florists and couriers', () => {
    expect(canManageRole('owner', 'owner')).toBe(true);
    expect(canManageRole('owner', 'admin')).toBe(true);
    expect(canManageRole('admin', 'florist')).toBe(true);
    expect(canManageRole('admin', 'courier')).toBe(true);
    expect(canManageRole('admin', 'admin')).toBe(false);
    expect(canManageRole('admin', 'owner')).toBe(false);
    expect(canManageRole('florist', 'courier')).toBe(false);
  });

  it('binds only florists and couriers to locations', () => {
    expect(isLocationScoped('florist')).toBe(true);
    expect(isLocationScoped('courier')).toBe(true);
    expect(isLocationScoped('admin')).toBe(false);
    expect(isLocationScoped('owner')).toBe(false);
  });
});

describe('location scope', () => {
  const shop = '0193a1b2-0000-7000-8000-000000000001';
  const otherShop = '0193a1b2-0000-7000-8000-000000000002';
  const user = (locations: AuthenticatedUser['locations']) =>
    ({ locations }) as AuthenticatedUser;

  it('lets a network-wide user into any location', () => {
    expect(canAccessLocation(user('all'), otherShop)).toBe(true);
  });

  it('lets a florist only into their own locations', () => {
    const florist = user([shop]);

    expect(canAccessLocation(florist, shop)).toBe(true);
    expect(() => assertLocationAccess(florist, otherShop)).toThrow(
      'No access to this location',
    );
  });
});
