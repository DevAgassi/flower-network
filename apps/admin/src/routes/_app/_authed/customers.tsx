import { Outlet, createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';
import { requirePermission } from '#/lib/require-permission';

// Layout of /customers/*: the whole section is read-only and needs customers:read.
export const Route = createFileRoute('/_app/_authed/customers')({
  beforeLoad: ({ context }) => requirePermission(context, 'customers:read'),
  notFoundComponent: RouteNotFound,
  component: Outlet,
});
