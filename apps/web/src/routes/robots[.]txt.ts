import { createFileRoute } from '@tanstack/react-router';
import { getServerEnv } from '#/env.server';

/** Lets every crawler in and points it to the sitemap (STF-01). */
export const Route = createFileRoute('/robots.txt')({
  server: {
    handlers: {
      GET: () =>
        new Response(
          `User-agent: *\nAllow: /\n\nSitemap: ${getServerEnv().SITE_URL}/sitemap.xml\n`,
          { headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
        ),
    },
  },
});
