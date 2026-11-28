import { Outlet, createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';
import { requirePermission } from '#/lib/require-permission';

// Layout of /taxonomies/*: the whole section (read and write) needs catalog:manage;
// without it the "no access" page replaces the content at the same URL.
export const Route = createFileRoute('/_app/_authed/taxonomies')({
  beforeLoad: ({ context }) => requirePermission(context, 'catalog:manage'),
  notFoundComponent: RouteNotFound,
  component: Outlet,
});
