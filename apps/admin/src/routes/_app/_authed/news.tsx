import { Outlet, createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';
import { requirePermission } from '#/lib/require-permission';

// Layout of /news/*: the whole section needs content:manage (CNT-06).
export const Route = createFileRoute('/_app/_authed/news')({
  beforeLoad: ({ context }) => requirePermission(context, 'content:manage'),
  notFoundComponent: RouteNotFound,
  component: Outlet,
});
