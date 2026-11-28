import { describe, expect, it } from 'vitest';
import {
  assignableRoles,
  needsLocations,
  staffActions,
  type StaffRole,
  type StaffUser,
} from './permissions';

const MANAGE: StaffUser['permissions'] = ['staff:read', 'staff:manage'];

function actor(role: StaffRole, permissions = MANAGE, id = 'me') {
  return { id, role, permissions };
}

describe('assignableRoles', () => {
  it('lets the owner assign every role', () => {
    expect(assignableRoles({ role: 'owner' })).toEqual([
      'owner',
      'admin',
      'florist',
      'courier',
    ]);
  });

  it('lets an admin assign only florist and courier', () => {
    expect(assignableRoles({ role: 'admin' })).toEqual(['florist', 'courier']);
  });

  it('gives florists and couriers nothing', () => {
    expect(assignableRoles({ role: 'florist' })).toEqual([]);
    expect(assignableRoles({ role: 'courier' })).toEqual([]);
  });
});

describe('needsLocations', () => {
  it.each([
    ['florist', true],
    ['courier', true],
    ['admin', false],
    ['owner', false],
  ] as const)('%s -> %s', (role, expected) => {
    expect(needsLocations(role)).toBe(expected);
  });
});

describe('staffActions', () => {
  it('lets the owner do everything with another member', () => {
    for (const role of ['owner', 'admin', 'florist', 'courier'] as const) {
      expect(staffActions(actor('owner'), { id: 'x', role })).toEqual({
        edit: true,
        changeRole: true,
        changeStatus: true,
        resetPassword: true,
      });
    }
  });

  it('lets an admin manage florists and couriers', () => {
    expect(staffActions(actor('admin'), { id: 'x', role: 'florist' })).toEqual({
      edit: true,
      changeRole: true,
      changeStatus: true,
      resetPassword: true,
    });
  });

  it('forbids an admin to touch owners and other admins', () => {
    const none = {
      edit: false,
      changeRole: false,
      changeStatus: false,
      resetPassword: false,
    };
    expect(staffActions(actor('admin'), { id: 'x', role: 'owner' })).toEqual(
      none,
    );
    expect(staffActions(actor('admin'), { id: 'x', role: 'admin' })).toEqual(
      none,
    );
  });

  it('lets nobody change their own role or status or reset their own password', () => {
    expect(
      staffActions(actor('owner', MANAGE, 'me'), { id: 'me', role: 'owner' }),
    ).toEqual({
      edit: true,
      changeRole: false,
      changeStatus: false,
      resetPassword: false,
    });
  });

  it('needs staff:manage', () => {
    expect(
      staffActions(actor('owner', ['staff:read']), { id: 'x', role: 'florist' })
        .edit,
    ).toBe(false);
  });
});
