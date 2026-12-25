import { createFileRoute } from '@tanstack/react-router';
import { pickDefaultLocale } from '@flower/i18n';
import { categorySplat } from '#/catalog/catalog-paths';
import { getServerEnv } from '#/env.server';
import { getNetworkSettings } from '#/i18n/network-settings';
import { isApiUnavailable, RETRY_AFTER_SECONDS } from '#/lib/api.server';
import { visitorApi } from '#/lib/visitor-api.server';
import { buildSitemap, type SitemapPage } from '#/seo/seo';

/**
 * Every page search engines should index, in every locale: home, all
 * products, stores, each category, each visible product (STF-01) and each
 * content page (CNT-01), that one only in the languages it is written in.
 * Slugs and paths are the same in every locale, so the base content is read.
 */
async function sitemapPages(): Promise<SitemapPage[]> {
  const api = visitorApi();
  const { data: trees, response } = await api.GET('/storefront/taxonomies');
  if (!trees)
    throw new Error(`API /storefront/taxonomies responded ${response.status}`);
  const pages: SitemapPage[] = [
    { path: '' },
    { path: '/products' },
    { path: '/stores' },
  ];
  for (const taxonomy of trees.items) {
    for (const taxon of taxonomy.taxons) {
      pages.push({ path: `/${categorySplat(taxonomy.slug, taxon.path)}` });
    }
  }
  let cursor: string | undefined;
  do {
    const { data: page, response: pageResponse } = await api.GET(
      '/storefront/sitemap',
      { params: { query: { cursor } } },
    );
    if (!page)
      throw new Error(
        `API /storefront/sitemap responded ${pageResponse.status}`,
      );
    for (const product of page.items) {
      pages.push({ path: `/p/${product.slug}`, lastmod: product.updatedAt });
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  do {
    const { data: page, response: pageResponse } = await api.GET(
      '/storefront/pages',
      { params: { query: { limit: 200, cursor } } },
    );
    if (!page)
      throw new Error(`API /storefront/pages responded ${pageResponse.status}`);
    for (const { slug, updatedAt, locales } of page.items) {
      pages.push({ path: `/${slug}`, lastmod: updatedAt, locales });
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return pages;
}

export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: async () => {
        try {
          const env = getServerEnv();
          const settings = await getNetworkSettings();
          const xml = buildSitemap(await sitemapPages(), {
            siteUrl: env.SITE_URL,
            locales: env.LOCALES,
            defaultLocale: pickDefaultLocale(
              settings.defaultLocale,
              env.LOCALES,
              env.DEFAULT_LOCALE,
            ),
          });
          return new Response(xml, {
            headers: { 'Content-Type': 'application/xml; charset=utf-8' },
          });
        } catch (error) {
          // A temporary outage is a 503 for crawlers, not a broken site.
          if (!isApiUnavailable(error)) throw error;
          return new Response('Service unavailable', {
            status: 503,
            headers: {
              'Retry-After': String(RETRY_AFTER_SECONDS),
              'Content-Type': 'text/plain; charset=utf-8',
            },
          });
        }
      },
    },
  },
});
