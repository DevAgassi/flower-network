import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { dayFormatter } from '#/i18n/units.server';
import { apiFailure } from '#/lib/api.server';
import { visitorApi } from '#/lib/visitor-api.server';
import { ARTICLE_CURSOR, ARTICLES_PAGE_SIZE } from './blog-search';
import { CONTENT_SLUG, withSections } from './content-page.server';
import type { ContentPage } from './content-section';

// Server functions of the news of the network (CNT-06).

interface Published {
  publishedAt: string;
  /** `publishedAt` as a day of the network, written in the locale. */
  publishedText: string;
}

export type NewsCard = ApiSchemas['StorefrontNewsCard'] & Published;
export interface NewsPage {
  items: NewsCard[];
  nextCursor: string | null;
}
export type NewsItem = ContentPage & Published & { updatedAt: string };

const localeInput = z.string().max(35);

/** Live news, the newest first. */
export const getNews = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      locale: localeInput,
      cursor: z.string().regex(ARTICLE_CURSOR).optional(),
    }),
  )
  .handler(async ({ data: query }): Promise<NewsPage> => {
    const [{ data, response }, day] = await Promise.all([
      visitorApi().GET('/storefront/news', {
        params: { query: { ...query, limit: ARTICLES_PAGE_SIZE } },
      }),
      dayFormatter(query.locale),
    ]);
    if (!data) throw apiFailure('/storefront/news', response.status);
    return {
      items: data.items.map((item) => ({
        ...item,
        publishedText: day(item.publishedAt),
      })),
      nextCursor: data.nextCursor,
    };
  });

/** One live news item; null when there is none at the address. */
export const getNewsItem = createServerFn({ method: 'GET' })
  .validator(z.object({ locale: localeInput, slug: z.string() }))
  .handler(async ({ data: { locale, slug } }): Promise<NewsItem | null> => {
    if (!CONTENT_SLUG.test(slug)) return null;
    const { data, response } = await visitorApi().GET(
      '/storefront/news/{slug}',
      { params: { path: { slug }, query: { locale } } },
    );
    if (response.status === 404) return null;
    if (!data) throw apiFailure('/storefront/news/{slug}', response.status);
    const { publishedAt, ...content } = data;
    const [page, day] = await Promise.all([
      withSections(content, locale),
      dayFormatter(locale),
    ]);
    return {
      ...page,
      publishedAt,
      publishedText: day(publishedAt),
      updatedAt: content.updatedAt,
    };
  });
