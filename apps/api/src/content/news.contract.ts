import { z } from 'zod';
import { localeQuery } from '../i18n/translations.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { articleCursorSchema, liveCardFields } from './articles.contract.js';
import { storefrontContentPageSchema } from './content.contract.js';

// News of the network, as visitors read it (CNT-06).

export const storefrontNewsQuerySchema = z.object({
  ...localeQuery,
  limit: paginationQuery.limit,
  cursor: articleCursorSchema.optional(),
});
export type StorefrontNewsQuery = z.infer<typeof storefrontNewsQuerySchema>;

export const storefrontNewsPageSchema = pageSchema(
  z.object(liveCardFields).meta({ id: 'StorefrontNewsCard' }),
  'StorefrontNewsPage',
  articleCursorSchema,
);
export type StorefrontNewsPageDto = z.infer<typeof storefrontNewsPageSchema>;

export const storefrontNewsSchema = storefrontContentPageSchema
  .extend({ publishedAt: liveCardFields.publishedAt })
  .meta({ id: 'StorefrontNews' });
export type StorefrontNewsDto = z.infer<typeof storefrontNewsSchema>;
