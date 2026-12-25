import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import type { ProductCard } from '#/catalog/catalog.functions';
import { moneyFormatter } from '#/i18n/money.server';
import { getNetworkSettings } from '#/i18n/network-settings';
import { contentLocale } from '#/i18n/units.server';
import { apiFailure } from '#/lib/api.server';
import { visitorApi } from '#/lib/visitor-api.server';
import { ARTICLE_CURSOR, ARTICLES_PAGE_SIZE } from './blog-search';
import { CONTENT_SLUG, withSections } from './content-page.server';
import type { ContentPage } from './content-section';

// Server functions of the blog (CNT-04).

export type ArticleCard = ApiSchemas['StorefrontArticleCard'];
export type ArticlePage = ApiSchemas['StorefrontArticlePage'];
export type Topics = ApiSchemas['StorefrontTopics'];
type TopicLink = ApiSchemas['StorefrontTopicLink'];

export interface Article extends ContentPage {
  publishedAt: string;
  /** `publishedAt` as a day of the network, written in the locale. */
  publishedText: string;
  updatedAt: string;
  rubric: TopicLink;
  tags: TopicLink[];
  /** Categories the article is about. */
  taxonIds: string[];
  products: ProductCard[];
}

/** Cards of a row on another page. */
const ROW_SIZE = 3;

const localeInput = z.string().max(35);

/** Live articles, the newest first; of one rubric or tag when given. */
export const getArticles = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      locale: localeInput,
      cursor: z.string().regex(ARTICLE_CURSOR).optional(),
      rubric: z.string().regex(CONTENT_SLUG).optional(),
      tag: z.string().regex(CONTENT_SLUG).optional(),
    }),
  )
  .handler(async ({ data }): Promise<ArticlePage> =>
    articles({ ...data, limit: ARTICLES_PAGE_SIZE }),
  );

/**
 * The newest articles about a category or a product, for a row on its page.
 * The page matters more than the row: without it when it cannot be loaded.
 */
export const getArticlesAbout = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      locale: localeInput,
      taxonId: z.uuid().optional(),
      productId: z.uuid().optional(),
    }),
  )
  .handler(async ({ data }): Promise<ArticleCard[]> => {
    try {
      return (await articles({ ...data, limit: ROW_SIZE })).items;
    } catch {
      return [];
    }
  });

/** Rubrics and tags that have live articles. */
export const getTopics = createServerFn({ method: 'GET' })
  .validator(z.object({ locale: localeInput }))
  .handler(async ({ data: { locale } }): Promise<Topics> => {
    const { data: topics, response } = await visitorApi().GET(
      '/storefront/topics',
      { params: { query: { locale } } },
    );
    if (!topics) throw apiFailure('/storefront/topics', response.status);
    return topics;
  });

/** A live article with everything its page shows; null when there is none. */
export const getArticle = createServerFn({ method: 'GET' })
  .validator(z.object({ locale: localeInput, slug: z.string() }))
  .handler(async ({ data: { locale, slug } }): Promise<Article | null> => {
    if (!CONTENT_SLUG.test(slug)) return null;
    const { data, response } = await visitorApi().GET(
      '/storefront/articles/{slug}',
      { params: { path: { slug }, query: { locale } } },
    );
    if (response.status === 404) return null;
    if (!data) throw apiFailure('/storefront/articles/{slug}', response.status);
    const { publishedAt, rubric, tags, taxonIds, products, ...content } = data;
    const [page, money, { timeZone }] = await Promise.all([
      withSections(content, locale),
      moneyFormatter(locale),
      getNetworkSettings(),
    ]);
    return {
      ...page,
      publishedAt,
      publishedText: new Intl.DateTimeFormat(contentLocale(locale), {
        dateStyle: 'long',
        timeZone,
      }).format(new Date(publishedAt)),
      updatedAt: content.updatedAt,
      rubric,
      tags,
      taxonIds,
      products: products.map((product) => ({
        ...product,
        priceMinText: money(product.priceMin),
      })),
    };
  });

async function articles(query: {
  locale: string;
  limit: number;
  cursor?: string;
  rubric?: string;
  tag?: string;
  taxonId?: string;
  productId?: string;
}): Promise<ArticlePage> {
  const { data, response } = await visitorApi().GET('/storefront/articles', {
    params: { query },
  });
  if (!data) throw apiFailure('/storefront/articles', response.status);
  return data;
}
