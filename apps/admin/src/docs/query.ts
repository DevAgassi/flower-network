import { queryOptions } from '@tanstack/react-query';
import { listDocs } from '#/server/docs.functions';
import type { StaffUser } from '#/staff/permissions';

/**
 * The documents the user may read (titles only). Keyed by user and role, so
 * signing in as someone else or a role change never shows a stale list.
 */
export function docsIndexQuery(me: Pick<StaffUser, 'id' | 'role'>) {
  return queryOptions({
    queryKey: ['docs', 'index', me.id, me.role],
    queryFn: () => listDocs(),
    staleTime: 5 * 60_000,
  });
}
