import { createFileRoute } from '@tanstack/react-router';
import { pickDefaultLocale } from '@flower/i18n';
import { categorySplat } from '#/catalog/catalog-paths';
import { INDEXED_TAG_ARTICLES } from '#/content/blog-search';
import { getServerEnv } from '#/env.server';
import { getNetworkSettings } from '#/i18n/network-settings';
import { isApiUnavailable, RETRY_AFTER_SECONDS } from '#/lib/api.server';
import { visitorApi } from '#/lib/visitor-api.server';
import { buildSitemap, type SitemapPage } from '#/seo/seo';

/**
 * Every page search engines should index, in every locale: home, all
 * products, stores, each category, each visible product (STF-01), each
 * content page (CNT-01), the blog (CNT-04), the holidays (CNT-05) and the news
 * (CNT-06); what staff wrote only in the languages it is written in. Slugs and
 * paths are the same in every locale, so the base content is read.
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
  return [
    ...pages,
    ...(await blogPages(api)),
    ...(await newsPages(api)),
    ...(await holidayPages(api)),
  ];
}

/** The blog, its rubrics, the tags worth indexing and every article; nothing while there are none. */
async function blogPages(
  api: ReturnType<typeof visitorApi>,
): Promise<SitemapPage[]> {
  const { data: topics, response } = await api.GET('/storefront/topics');
  if (!topics)
    throw new Error(`API /storefront/topics responded ${response.status}`);
  const articles: SitemapPage[] = [];
  let cursor: string | undefined;
  do {
    const { data: page, response: pageResponse } = await api.GET(
      '/storefront/articles',
      { params: { query: { limit: 200, cursor } } },
    );
    if (!page)
      throw new Error(
        `API /storefront/articles responded ${pageResponse.status}`,
      );
    for (const { slug, updatedAt, locales } of page.items) {
      articles.push({ path: `/blog/${slug}`, lastmod: updatedAt, locales });
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  if (!articles.length) return [];
  return [
    { path: '/blog' },
    ...topics.rubrics.map(({ slug }) => ({ path: `/blog/rubric/${slug}` })),
    ...topics.tags
      .filter((tag) => tag.articles >= INDEXED_TAG_ARTICLES)
      .map(({ slug }) => ({ path: `/blog/tag/${slug}` })),
    ...articles,
  ];
}

/** The list of news and every item of it (CNT-06); nothing while there is none. */
async function newsPages(
  api: ReturnType<typeof visitorApi>,
): Promise<SitemapPage[]> {
  const news: SitemapPage[] = [];
  let cursor: string | undefined;
  do {
    const { data: page, response } = await api.GET('/storefront/news', {
      params: { query: { limit: 200, cursor } },
    });
    if (!page)
      throw new Error(`API /storefront/news responded ${response.status}`);
    for (const { slug, updatedAt, locales } of page.items) {
      news.push({ path: `/news/${slug}`, lastmod: updatedAt, locales });
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return news.length ? [{ path: '/news' }, ...news] : [];
}

/** The holiday calendar (CNT-05); nothing while it is empty. */
async function holidayPages(
  api: ReturnType<typeof visitorApi>,
): Promise<SitemapPage[]> {
  const { data, response } = await api.GET('/storefront/holidays');
  if (!data)
    throw new Error(`API /storefront/holidays responded ${response.status}`);
  return data.items.length ? [{ path: '/holidays' }] : [];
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
