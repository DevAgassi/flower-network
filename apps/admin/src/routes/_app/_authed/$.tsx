import { createFileRoute } from '@tanstack/react-router';
import { RouteNotFound } from '#/components/route-not-found';

// Any unknown address inside the signed-in layout.
export const Route = createFileRoute('/_app/_authed/$')({
  component: () => <RouteNotFound />,
});
