import { Outlet, createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';
import { requirePermission } from '#/lib/require-permission';

// Layout of /refunds/*: the whole section needs orders:read; refunding needs payments:refund, see the pages.
export const Route = createFileRoute('/_app/_authed/refunds')({
  beforeLoad: ({ context }) => requirePermission(context, 'orders:read'),
  notFoundComponent: RouteNotFound,
  component: Outlet,
});
