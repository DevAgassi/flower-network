import { createRouter as createTanStackRouter } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';
import { getContext } from './integrations/tanstack-query/root-provider';

export function getRouter() {
  const context = getContext();

  return createTanStackRouter({
    routeTree,
    context,
    scrollRestoration: true,
    // Hovering a link preloads its route; the router keeps preloaded loader data
    // for its default 30 s. Loaders call server functions directly (not through
    // TanStack Query), so a preload stale time of 0 would refetch on every hover.
    // Changes call router.invalidate(), which drops this cache.
    defaultPreload: 'intent',
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
