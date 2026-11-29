import { Outlet, createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';
import { requirePermission } from '#/lib/require-permission';

// Layout of /stock-transfers/*: the whole section needs inventory:read; changes need more, see the pages.
export const Route = createFileRoute('/_app/_authed/stock-transfers')({
  beforeLoad: ({ context }) => requirePermission(context, 'inventory:read'),
  notFoundComponent: RouteNotFound,
  component: Outlet,
});
