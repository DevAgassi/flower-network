import { Outlet, createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';
import { requirePermission } from '#/lib/require-permission';

// Layout of /pos/shifts/*: the history and the reports need pos:shifts.
export const Route = createFileRoute('/_app/_authed/pos/shifts')({
  beforeLoad: ({ context }) => requirePermission(context, 'pos:shifts'),
  notFoundComponent: RouteNotFound,
  component: Outlet,
});
