import { Outlet, createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';
import { requirePermission } from '#/lib/require-permission';

// Layout of /fiscal/*: the whole section needs fiscal:read.
export const Route = createFileRoute('/_app/_authed/fiscal')({
  beforeLoad: ({ context }) => requirePermission(context, 'fiscal:read'),
  notFoundComponent: RouteNotFound,
  component: Outlet,
});
