import { Outlet, createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';
import { requirePermission } from '#/lib/require-permission';

// Layout of /goods-receipts/*: the whole section needs procurement:read; changes need more, see the pages.
export const Route = createFileRoute('/_app/_authed/goods-receipts')({
  beforeLoad: ({ context }) => requirePermission(context, 'procurement:read'),
  notFoundComponent: RouteNotFound,
  component: Outlet,
});
