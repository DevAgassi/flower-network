import { z } from 'zod';
import { localeQuery } from '../i18n/translations.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import {
  segmentPattern,
  STOREFRONT_PAGES,
} from '../storefront/storefront-pages.js';
import {
  CONTENT_LIMITS,
  contentPhotoSchema,
  pageContentSchema,
  storefrontBlockSchema,
} from './content-blocks.js';
import { PAGE_TEMPLATES } from './page-templates.js';

/** Names no page can take: the storefront's own pages and the coming list of news. */
const RESERVED = [...STOREFRONT_PAGES, 'news'];

const segment = z.string().trim().min(1).max(100);

/** Address of a page: `/uk/<slug>`. */
export const pageSlugSchema = segment.regex(
  segmentPattern(RESERVED),
  'Lowercase a-z, 0-9 and single hyphens; not the name of a storefront page',
);

/** Address of a page of any kind; one of the kind `page` must also pass `pageSlugSchema`. */
export const contentSlugSchema = segment
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    'Lowercase a-z, 0-9 and single hyphens only',
  )
  .meta({
    example: 'delivery',
    description: `Last part of the address, unique among its kind. For a page not a name of a storefront page: ${RESERVED.join(', ')}`,
  });

/** What staff can write; the storefront has a place for each (`content.schema.ts`). */
export const contentKindSchema = z.enum(['page', 'article']).meta({
  description: '`page`: `/{slug}`; `article`: `/blog/{slug}`',
});

export const pageIdSchema = z.uuid().toLowerCase();
export const pageLocaleSchema = z.string().trim().min(1).max(35);

const draftVersion = z.number().int().min(1).meta({
  description:
    'Version of the draft the change was made from; `409 draft_changed` when it is not the current one',
});

const revisionSchema = z
  .object({
    number: z.number().int(),
    publishAt: z.iso.datetime(),
    draftVersion: z.number().int(),
  })
  .meta({ id: 'ContentRevision' });
export type RevisionDto = z.infer<typeof revisionSchema>;

const summaryFields = {
  id: z.uuid(),
  kind: contentKindSchema,
  slug: z.string(),
  rubricId: z.uuid().nullable().meta({
    description: 'Rubric of an article; null for any other kind',
  }),
  status: z.enum(['draft', 'scheduled', 'published']).meta({
    description:
      '`published`: visitors see it now; `scheduled`: they will; a published page may have a newer revision in `scheduled` too',
  }),
  live: revisionSchema
    .nullable()
    .meta({ description: 'The revision visitors see' }),
  scheduled: revisionSchema
    .nullable()
    .meta({ description: 'The revision that waits for its time' }),
  draftVersion: z.number().int(),
  changed: z.boolean().meta({
    description: 'The draft differs from the newest revision, or there is none',
  }),
  footerPosition: z.number().int().nullable().meta({
    description: 'Place among the links of the footer; null when not there',
  }),
  updatedAt: z.iso.datetime(),
};

export const contentPageSummarySchema = z
  .object({
    ...summaryFields,
    title: z.string().meta({ description: 'Heading of the default version' }),
    locales: z
      .array(z.string())
      .meta({ description: 'Languages with a version of their own' }),
  })
  .meta({ id: 'ContentPageSummary' });
export type ContentPageSummaryDto = z.infer<typeof contentPageSummarySchema>;
export const contentPagePageSchema = pageSchema(
  contentPageSummarySchema,
  'ContentPagePage',
);
export type ContentPagePageDto = z.infer<typeof contentPagePageSchema>;

export const contentMediaSchema = contentPhotoSchema
  .extend({ id: z.uuid() })
  .meta({ id: 'ContentMedia' });
export type ContentMediaDto = z.infer<typeof contentMediaSchema>;

export const contentPageSchema = z
  .object({
    ...summaryFields,
    slugLocked: z.boolean().meta({
      description: 'The page has been live: its address cannot change',
    }),
    draft: z.object({
      base: pageContentSchema,
      translations: z.record(z.string(), pageContentSchema).meta({
        description: 'Whole versions of other languages, by locale',
      }),
    }),
    media: z.array(contentMediaSchema),
    links: z
      .object({
        tagIds: z.array(z.uuid()),
        taxonIds: z.array(z.uuid()),
        products: z
          .array(z.object({ id: z.uuid(), name: z.string() }))
          .meta({ description: 'In the order the storefront shows them' }),
      })
      .nullable()
      .meta({
        description:
          'What an article is linked with, without the categories and products that are deleted; null for any other kind',
      }),
  })
  .meta({ id: 'ContentPage' });
export type ContentPageDto = z.infer<typeof contentPageSchema>;

export const listContentPagesQuerySchema = z.object({
  ...paginationQuery,
  kind: contentKindSchema.default('page'),
});
export type ListContentPagesQuery = z.infer<typeof listContentPagesQuerySchema>;

export const createContentPageRequestSchema = z
  .object({
    kind: contentKindSchema.optional(),
    slug: contentSlugSchema,
    rubricId: z.uuid().toLowerCase().optional().meta({
      description: 'Rubric of an article: required for one, refused otherwise',
    }),
    title: pageContentSchema.shape.title.min(1),
    template: z.enum(PAGE_TEMPLATES).optional().meta({
      description:
        'Text to start from, in every language it has; omit for an empty draft. `title` replaces the title of the default version. A page with `[[examples]]` left cannot be published',
    }),
  })
  .meta({ id: 'CreateContentPageRequest' });
export type CreateContentPageRequest = z.infer<
  typeof createContentPageRequestSchema
>;

/** Most tags, categories or products of one article. */
export const MAX_ARTICLE_LINKS = 12;

const linkIds = z
  .array(z.uuid().toLowerCase())
  .max(MAX_ARTICLE_LINKS)
  .refine((ids) => new Set(ids).size === ids.length, 'An id is given twice');

export const updateContentPageRequestSchema = z
  .object({
    slug: contentSlugSchema,
    rubricId: z.uuid().toLowerCase().meta({
      description: 'Another rubric of an article. Works at once, as the links',
    }),
    tagIds: linkIds.meta({ description: 'All tags of an article' }),
    taxonIds: linkIds.meta({
      description:
        'All categories an article is about: they are linked from it, and it from their pages',
    }),
    productIds: linkIds.meta({
      description: 'All products of an article, in the order to show them',
    }),
    footerPosition: z.number().int().min(1).max(99).nullable().meta({
      description:
        'Place among the links of the footer, the smallest first; null takes the link away. Works at once, for a live page',
    }),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({ id: 'UpdateContentPageRequest' });
export type UpdateContentPageRequest = z.infer<
  typeof updateContentPageRequestSchema
>;

export const saveDraftRequestSchema = z
  .object({
    version: draftVersion,
    content: pageContentSchema
      .refine(
        ({ blocks }) => new Set(blocks.map((b) => b.id)).size === blocks.length,
        { path: ['blocks'], message: 'Two blocks have one id' },
      )
      .refine(
        (content) =>
          Buffer.byteLength(JSON.stringify(content)) <= CONTENT_LIMITS.bytes,
        `The page is longer than ${CONTENT_LIMITS.bytes} bytes`,
      ),
  })
  .meta({ id: 'SaveDraftRequest' });
export type SaveDraftRequest = z.infer<typeof saveDraftRequestSchema>;

export const draftVersionQuerySchema = z.object({
  version: z.coerce.number().int().min(1),
});
export type DraftVersionQuery = z.infer<typeof draftVersionQuerySchema>;

export const publishRequestSchema = z
  .object({
    version: draftVersion,
    publishAt: z.iso.datetime({ offset: true }).optional().meta({
      description: 'When visitors see it, at most a year ahead; omit for now',
    }),
  })
  .meta({ id: 'PublishContentPageRequest' });
export type PublishRequest = z.infer<typeof publishRequestSchema>;

export const createPreviewRequestSchema = z
  .object({
    locale: pageLocaleSchema.meta({
      description: 'Language the link opens in',
      example: 'uk',
    }),
  })
  .meta({ id: 'CreateContentPreviewRequest' });
export type CreatePreviewRequest = z.infer<typeof createPreviewRequestSchema>;

export const contentPreviewSchema = z
  .object({
    url: z.url().meta({
      description:
        'Page of the storefront that shows the draft; whoever has it can read the draft',
    }),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: 'ContentPreview' });
export type ContentPreviewDto = z.infer<typeof contentPreviewSchema>;

/** The token travels in a header: addresses are logged. */
export const PREVIEW_TOKEN_HEADER = 'x-preview-token';

/** 256 random bits in base64url. */
export const previewTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

// ---- Public, for the storefront ----

export const ownLocales = z.array(z.string()).meta({
  description:
    'Languages with a version of their own; any other shows the default one',
});
export const shownLocale = z.string().nullable().meta({
  description:
    'Language of this content; null for the default version, shown when the requested language has none',
});

export const storefrontPageQuerySchema = z.object(localeQuery);
export type StorefrontPageQuery = z.infer<typeof storefrontPageQuerySchema>;

export const listStorefrontPagesQuerySchema = z.object(paginationQuery);
export type ListStorefrontPagesQuery = z.infer<
  typeof listStorefrontPagesQuerySchema
>;

export const storefrontContentPageSchema = z
  .object({
    slug: z.string(),
    title: z.string(),
    seoTitle: z.string().nullable(),
    seoDescription: z.string().nullable(),
    summary: z.string().nullable().meta({
      description: 'What an article is about; null for a page',
    }),
    cover: contentPhotoSchema.nullable().meta({
      description: 'Photo of an article; null for a page',
    }),
    blocks: z.array(storefrontBlockSchema),
    locale: shownLocale,
    locales: ownLocales,
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'StorefrontContentPage' });
export type StorefrontContentPageDto = z.infer<
  typeof storefrontContentPageSchema
>;

export const storefrontFooterSchema = z
  .object({
    items: z.array(
      z
        .object({
          slug: z.string(),
          title: z.string(),
          locale: z.string().nullable().meta({
            description:
              'Language of the title; null for the default version of the page',
          }),
        })
        .meta({ id: 'StorefrontFooterLink' }),
    ),
    sections: z.array(z.enum(['blog', 'holidays'])).meta({
      description: 'Lists of the storefront that have something to show',
    }),
  })
  .meta({ id: 'StorefrontFooter' });
export type StorefrontFooterDto = z.infer<typeof storefrontFooterSchema>;

export const storefrontContentPageListSchema = pageSchema(
  z
    .object({
      slug: z.string(),
      locales: ownLocales,
      updatedAt: z.iso.datetime(),
    })
    .meta({ id: 'StorefrontContentPageEntry' }),
  'StorefrontContentPagePage',
);
export type StorefrontContentPageListDto = z.infer<
  typeof storefrontContentPageListSchema
>;
