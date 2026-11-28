import { notFound } from '@tanstack/react-router';
import type { Permission } from '#/navigation';
import type { StaffUser } from '#/staff/permissions';

/**
 * Route guard for `beforeLoad`: without the permission the route is replaced
 * by the "no access" page at the same URL (see `RouteNotFound`). Convenience
 * only: the API enforces every permission itself.
 */
export function requirePermission(
  context: { me: Pick<StaffUser, 'permissions'> },
  permission: Permission,
): void {
  if (!context.me.permissions.includes(permission)) {
    throw notFound({ data: { reason: 'noAccess' } });
  }
}
