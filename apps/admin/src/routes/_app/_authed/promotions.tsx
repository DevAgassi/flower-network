import { Outlet, createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';
import { requirePermission } from '#/lib/require-permission';

// Layout of /promotions/*: the whole section (read and write) needs promotions:manage;
// without it the "no access" page replaces the content at the same URL.
export const Route = createFileRoute('/_app/_authed/promotions')({
  beforeLoad: ({ context }) => requirePermission(context, 'promotions:manage'),
  notFoundComponent: RouteNotFound,
  component: Outlet,
});
