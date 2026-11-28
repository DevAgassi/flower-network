import { Outlet, createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';
import { requirePermission } from '#/lib/require-permission';

// Layout of /staff/*: everything below needs staff:read; without it the
// "no access" page replaces the content at the same URL.
export const Route = createFileRoute('/_app/_authed/staff')({
  beforeLoad: ({ context }) => requirePermission(context, 'staff:read'),
  notFoundComponent: RouteNotFound,
  component: Outlet,
});
