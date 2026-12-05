import { Outlet, createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';

// Layout of /pos/*: the counter (/pos) needs pos:sell, the shift history (/pos/shifts/*) needs pos:shifts; each page checks its own.
export const Route = createFileRoute('/_app/_authed/pos')({
  notFoundComponent: RouteNotFound,
  component: Outlet,
});
