import { Outlet, createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';
import { requirePermission } from '#/lib/require-permission';

// Layout of /orders/*: reading needs orders:read; each action has its own permission, see the order page.
export const Route = createFileRoute('/_app/_authed/orders')({
  beforeLoad: ({ context }) => requirePermission(context, 'orders:read'),
  notFoundComponent: RouteNotFound,
  component: Outlet,
});
