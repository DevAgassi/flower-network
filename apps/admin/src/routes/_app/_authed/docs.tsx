import { Outlet, createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';

// Layout of /docs/*: open to every signed-in user; the server sends only the
// documents the user's role may read.
export const Route = createFileRoute('/_app/_authed/docs')({
  notFoundComponent: RouteNotFound,
  component: Outlet,
});
