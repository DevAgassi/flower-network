import { z } from 'zod';
import {
  nameTranslations,
  nameTranslationsPatch,
} from '../catalog/catalog.contract.js';
import { storefrontProductCardSchema } from '../catalog/storefront.contract.js';
import { localeQuery } from '../i18n/translations.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { ARTICLE_CURSOR } from './article-cursor.js';
import { contentPhotoSchema } from './content-blocks.js';
import {
  contentSlugSchema,
  ownLocales,
  shownLocale,
  storefrontContentPageSchema,
} from './content.contract.js';
import { contentTopicKind } from './content.schema.js';

// Articles: their rubrics and tags for staff, and what visitors read (CNT-04).

export const topicIdSchema = z.uuid().toLowerCase();
const topicKind = z.enum(contentTopicKind.enumValues).meta({
  description:
    '`rubric`: the one section of the blog an article is in; `tag`: a subject that joins articles of different rubrics',
});
const topicName = z.string().trim().min(1).max(100);
const topicPosition = z.number().int().min(0).max(10_000);

export const contentTopicSchema = z
  .object({
    id: z.uuid(),
    kind: topicKind,
    slug: z.string(),
    name: z.string(),
    position: z.number().int(),
    translations: nameTranslations,
  })
  .meta({ id: 'ContentTopic' });
export type ContentTopicDto = z.infer<typeof contentTopicSchema>;

export const contentTopicListSchema = z
  .object({ items: z.array(contentTopicSchema) })
  .meta({ id: 'ContentTopicList' });
export type ContentTopicListDto = z.infer<typeof contentTopicListSchema>;

export const createContentTopicRequestSchema = z
  .object({
    kind: topicKind,
    slug: contentSlugSchema.meta({
      example: 'care',
      description: 'Last part of the address; it cannot be changed later',
    }),
    name: topicName,
    position: topicPosition.default(0),
  })
  .meta({ id: 'CreateContentTopicRequest' });
export type CreateContentTopicRequest = z.infer<
  typeof createContentTopicRequestSchema
>;

export const updateContentTopicRequestSchema = z
  .object({
    name: topicName,
    position: topicPosition,
    translations: nameTranslationsPatch,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({ id: 'UpdateContentTopicRequest' });
export type UpdateContentTopicRequest = z.infer<
  typeof updateContentTopicRequestSchema
>;

// ---- Public, for the storefront ----

const topicLink = z
  .object({ slug: z.string(), name: z.string() })
  .meta({ id: 'StorefrontTopicLink' });

const counted = z
  .object({
    slug: z.string(),
    name: z.string(),
    articles: z.number().int().meta({ description: 'Live articles in it' }),
  })
  .meta({ id: 'StorefrontTopic' });

export const storefrontTopicsSchema = z
  .object({ rubrics: z.array(counted), tags: z.array(counted) })
  .meta({ id: 'StorefrontTopics' });
export type StorefrontTopicsDto = z.infer<typeof storefrontTopicsSchema>;

/** Position in a list of articles or of news. */
export const articleCursorSchema = z.string().regex(ARTICLE_CURSOR);
const topicSlug = z.string().trim().min(1).max(100);

export const storefrontArticlesQuerySchema = z.object({
  ...localeQuery,
  limit: paginationQuery.limit,
  cursor: articleCursorSchema.optional(),
  rubric: topicSlug.optional(),
  tag: topicSlug.optional(),
  taxonId: z.uuid().optional(),
  productId: z.uuid().optional(),
});
export type StorefrontArticlesQuery = z.infer<
  typeof storefrontArticlesQuerySchema
>;

const publishedAt = z.iso.datetime().meta({
  description: 'When it first became live; a later edition does not change it',
});

/** What a list shows of an article or of news. */
export const liveCardFields = {
  slug: z.string(),
  title: z.string(),
  summary: z.string().nullable(),
  cover: contentPhotoSchema.nullable(),
  publishedAt,
  updatedAt: z.iso.datetime(),
  locale: shownLocale,
  locales: ownLocales,
};

export const storefrontArticleCardSchema = z
  .object({ ...liveCardFields, rubric: topicLink })
  .meta({ id: 'StorefrontArticleCard' });

export const storefrontArticlePageSchema = pageSchema(
  storefrontArticleCardSchema,
  'StorefrontArticlePage',
  articleCursorSchema,
);
export type StorefrontArticlePageDto = z.infer<
  typeof storefrontArticlePageSchema
>;

export const storefrontArticleSchema = storefrontContentPageSchema
  .extend({
    publishedAt,
    rubric: topicLink,
    tags: z.array(topicLink),
    taxonIds: z.array(z.uuid()).meta({
      description: 'Categories the article is about',
    }),
    products: z.array(storefrontProductCardSchema).meta({
      description: 'Its products a visitor can buy, in the order of staff',
    }),
  })
  .meta({ id: 'StorefrontArticle' });
export type StorefrontArticleDto = z.infer<typeof storefrontArticleSchema>;
