import { createApiClient } from '@flower/api-client';
import { createFileRoute } from '@tanstack/react-router';
import { pickDefaultLocale } from '@flower/i18n';
import { categorySplat } from '#/catalog/catalog-paths';
import { getServerEnv } from '#/env.server';
import { getNetworkSettings } from '#/i18n/network-settings';
import { buildSitemap, type SitemapPage } from '#/seo/seo';

/**
 * Every page search engines should index, in every locale: home, all
 * products, each category and each visible product (STF-01). Slugs and
 * paths are the same in every locale, so the base content is read.
 */
async function sitemapPages(apiUrl: string): Promise<SitemapPage[]> {
  const api = createApiClient(apiUrl);
  const { data: trees, response } = await api.GET('/storefront/taxonomies');
  if (!trees)
    throw new Error(`API /storefront/taxonomies responded ${response.status}`);
  const pages: SitemapPage[] = [{ path: '' }, { path: '/products' }];
  for (const taxonomy of trees.items) {
    for (const taxon of taxonomy.taxons) {
      pages.push({ path: `/c/${categorySplat(taxonomy.slug, taxon.path)}` });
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
  return pages;
}

export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: async () => {
        const env = getServerEnv();
        const settings = await getNetworkSettings();
        const xml = buildSitemap(await sitemapPages(env.API_URL), {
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
      },
    },
  },
});
