import { Outlet, createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';
import { requirePermission } from '#/lib/require-permission';

// Layout of /locations/*: the whole section (read and write) needs locations:manage;
// without it the "no access" page replaces the content at the same URL.
export const Route = createFileRoute('/_app/_authed/locations')({
  beforeLoad: ({ context }) => requirePermission(context, 'locations:manage'),
  notFoundComponent: RouteNotFound,
  component: Outlet,
});
