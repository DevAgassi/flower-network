import type { ApiSchemas } from '@flower/api-client';

export type StaffRole = ApiSchemas['StaffRole'];
export type StaffStatus = ApiSchemas['StaffStatus'];
export type StaffUser = ApiSchemas['StaffUser'];
export type StaffMember = ApiSchemas['StaffMember'];

export const STAFF_ROLES = [
  'owner',
  'admin',
  'florist',
  'courier',
] as const satisfies readonly StaffRole[];

export const STAFF_STATUSES = [
  'active',
  'disabled',
] as const satisfies readonly StaffStatus[];

/** Who the signed-in user may act on; only what the rules need. */
type Actor = Pick<StaffUser, 'id' | 'role' | 'permissions'>;
type Target = Pick<StaffMember, 'id' | 'role'>;

/**
 * Mirror of the API rules (docs/modules/identity/roles.md); the API stays the
 * authority and answers 403 anyway. Used only to hide what would be refused.
 */

/** Roles the user may give to a staff member. */
export function assignableRoles(me: Pick<StaffUser, 'role'>): StaffRole[] {
  if (me.role === 'owner') return [...STAFF_ROLES];
  if (me.role === 'admin') return ['florist', 'courier'];
  return [];
}

/** Roles bound to specific locations; the others work everywhere. */
export function needsLocations(role: StaffRole): boolean {
  return role === 'florist' || role === 'courier';
}

export interface StaffActions {
  edit: boolean;
  changeRole: boolean;
  changeStatus: boolean;
  resetPassword: boolean;
}

export function staffActions(me: Actor, member: Target): StaffActions {
  const edit =
    me.permissions.includes('staff:manage') &&
    (me.role === 'owner' || needsLocations(member.role));
  const other = member.id !== me.id;
  return {
    edit,
    changeRole: edit && other,
    changeStatus: edit && other,
    resetPassword: edit && other,
  };
}
