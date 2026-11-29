import type { ApiSchemas } from '@flower/api-client';

type Scope = ApiSchemas['StaffUser']['locations'];
type LocationLike = { id: string; status: string };

/**
 * Active locations the user works with, in the order the API gave them:
 * every active one for `'all'`, otherwise only those whose id is in the list.
 * Convenience only: the API enforces location access.
 */
export function accessibleLocations<T extends LocationLike>(
  locations: readonly T[],
  scope: Scope,
): T[] {
  return locations.filter(
    (location) =>
      location.status === 'active' &&
      (scope === 'all' || scope.includes(location.id)),
  );
}

/** Whether the user works at the location (archived or not): always for `'all'`, otherwise only when its id is listed. */
export function canAccessLocation(scope: Scope, locationId: string): boolean {
  return scope === 'all' || scope.includes(locationId);
}
