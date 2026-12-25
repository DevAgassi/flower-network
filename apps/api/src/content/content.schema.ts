import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { products, taxons } from '../catalog/catalog.schema.js';
import { users } from '../identity/identity.schema.js';
import type { PageVersions } from './content-blocks.js';
import type { HolidayRule } from './holiday-dates.js';

/** Where a page lives: `/uk/<slug>`, `/uk/blog/<slug>` (CNT-04) or `/uk/news/<slug>` (CNT-06). */
export const contentKind = pgEnum('content_kind', ['page', 'article', 'news']);
export type ContentKind = (typeof contentKind.enumValues)[number];

export const contentTopicKind = pgEnum('content_topic_kind', ['rubric', 'tag']);
export type ContentTopicKind = (typeof contentTopicKind.enumValues)[number];

/**
 * Ready lists that sort articles (CNT-04): an article is in one rubric and
 * has any tags. The kind and the address of a topic never change.
 */
export const contentTopics = pgTable(
  'content_topics',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    kind: contentTopicKind('kind').notNull(),
    /** `/uk/blog/<kind>/<slug>` */
    slug: varchar('slug', { length: 100 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    position: integer('position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('content_topics_kind_slug_unique').on(t.kind, t.slug),
    check(
      'content_topics_slug_format',
      sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`,
    ),
    check('content_topics_name_not_blank', sql`btrim(${t.name}) <> ''`),
    check('content_topics_position_range', sql`${t.position} >= 0`),
  ],
);
export type ContentTopic = typeof contentTopics.$inferSelect;

/** Names of topics in other languages (ADR-13). */
export const contentTopicTranslations = pgTable(
  'content_topic_translations',
  {
    topicId: uuid('topic_id')
      .notNull()
      .references(() => contentTopics.id, { onDelete: 'cascade' }),
    locale: varchar('locale', { length: 35 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.topicId, t.locale] }),
    check(
      'content_topic_translations_name_not_blank',
      sql`btrim(${t.name}) <> ''`,
    ),
  ],
);

/**
 * A page staff write (CNT-01): its address and its one draft. Visitors never
 * read this row's draft, only a revision of it. Every write of a page, its
 * revisions, its photos and its links takes the lock of this row first.
 */
export const contentPages = pgTable(
  'content_pages',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Never changes. */
    kind: contentKind('kind').notNull().default('page'),
    /** Last segment of the address, unique among its kind. Permanent once the page was live. */
    slug: varchar('slug', { length: 100 }).notNull(),
    /** Every article has one, nothing else does. No cascade: a rubric with articles stays. */
    rubricId: uuid('rubric_id').references(() => contentTopics.id),
    draft: jsonb('draft').$type<PageVersions>().notNull(),
    /** Grows with every change of the draft; a write names the one it was made from. */
    draftVersion: integer('draft_version').notNull().default(1),
    /** Place among the links of the footer (CNT-03); null when it is not there. Works without publishing. */
    footerPosition: integer('footer_position'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('content_pages_kind_slug_unique').on(t.kind, t.slug),
    index('content_pages_rubric_idx').on(t.rubricId),
    check(
      'content_pages_rubric_of_article',
      sql`(${t.kind} = 'article') = (${t.rubricId} is not null)`,
    ),
    check(
      'content_pages_footer_only_pages',
      sql`${t.kind} = 'page' or ${t.footerPosition} is null`,
    ),
    check(
      'content_pages_slug_format',
      sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`,
    ),
    check('content_pages_draft_version_positive', sql`${t.draftVersion} > 0`),
    check(
      'content_pages_footer_position_positive',
      sql`${t.footerPosition} > 0`,
    ),
  ],
);
export type ContentPage = typeof contentPages.$inferSelect;

// What an article is linked with (CNT-04). Not a part of the draft: a change
// works at once. Catalog rows are deleted softly, so a link can lead to one
// that is gone; reading leaves it out.

/** Topics of the kind `tag` (`db:verify` checks it). */
export const contentPageTags = pgTable(
  'content_page_tags',
  {
    pageId: uuid('page_id')
      .notNull()
      .references(() => contentPages.id, { onDelete: 'cascade' }),
    topicId: uuid('topic_id')
      .notNull()
      .references(() => contentTopics.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.topicId] }),
    index('content_page_tags_topic_idx').on(t.topicId),
  ],
);

export const contentPageTaxons = pgTable(
  'content_page_taxons',
  {
    pageId: uuid('page_id')
      .notNull()
      .references(() => contentPages.id, { onDelete: 'cascade' }),
    taxonId: uuid('taxon_id')
      .notNull()
      .references(() => taxons.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.taxonId] }),
    index('content_page_taxons_taxon_idx').on(t.taxonId),
  ],
);

export const contentPageProducts = pgTable(
  'content_page_products',
  {
    pageId: uuid('page_id')
      .notNull()
      .references(() => contentPages.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    /** In the order staff chose them. */
    position: integer('position').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.productId] }),
    index('content_page_products_product_idx').on(t.productId),
  ],
);

/**
 * A copy of the draft made when it was published; its content never changes.
 * The live one is the highest number that is not withdrawn and whose
 * `publish_at` has come: a schedule needs no job. At most one waits for its
 * time (`db:verify` checks it).
 */
export const contentRevisions = pgTable(
  'content_revisions',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    pageId: uuid('page_id')
      .notNull()
      .references(() => contentPages.id, { onDelete: 'cascade' }),
    /** 1, 2, 3… within the page. */
    number: integer('number').notNull(),
    content: jsonb('content').$type<PageVersions>().notNull(),
    /** `content_pages.draft_version` it was made from. */
    draftVersion: integer('draft_version').notNull(),
    publishAt: timestamp('publish_at', { withTimezone: true }).notNull(),
    /** Unpublished, or its schedule cancelled; before `publish_at` it was never live. */
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
    publishedBy: uuid('published_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique('content_revisions_page_number_unique').on(t.pageId, t.number),
    check('content_revisions_number_positive', sql`${t.number} > 0`),
  ],
);
export type ContentRevision = typeof contentRevisions.$inferSelect;

/**
 * A photo uploaded to a page, for its blocks in any language. The bytes live
 * in S3 under `storage_key`. The texts of a photo are in the block, because
 * they depend on the language and the place.
 */
export const contentMedia = pgTable(
  'content_media',
  {
    id: uuid('id').primaryKey(),
    pageId: uuid('page_id')
      .notNull()
      .references(() => contentPages.id, { onDelete: 'cascade' }),
    storageKey: varchar('storage_key', { length: 300 }).notNull(),
    contentType: varchar('content_type', { length: 100 }).notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    byteSize: integer('byte_size').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('content_media_page_idx').on(t.pageId),
    uniqueIndex('content_media_storage_key_unique').on(t.storageKey),
    check('content_media_key_format', sql`${t.storageKey} ~ '^media/'`),
    check(
      'content_media_size_positive',
      sql`${t.width} > 0 and ${t.height} > 0 and ${t.byteSize} > 0`,
    ),
  ],
);
export type ContentMedia = typeof contentMedia.$inferSelect;

/**
 * A day flowers are given (CNT-05). It holds a rule, never a date: the next
 * date is computed when it is read.
 */
export const holidays = pgTable(
  'holidays',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** ISO 3166-1; only those of the country of the network are read. */
    country: char('country', { length: 2 }).notNull(),
    /** Entry of the ready list it came from; null for one staff added. */
    code: varchar('code', { length: 50 }),
    name: varchar('name', { length: 100 }).notNull(),
    description: varchar('description', { length: 300 }),
    rule: jsonb('rule').$type<HolidayRule>().notNull(),
    taxonId: uuid('taxon_id').references(() => taxons.id, {
      onDelete: 'set null',
    }),
    /** A page of the kind `article`. */
    articleId: uuid('article_id').references(() => contentPages.id, {
      onDelete: 'set null',
    }),
    shown: boolean('shown').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    // Rows without a code never conflict: nulls are distinct.
    uniqueIndex('holidays_country_code_unique').on(t.country, t.code),
    index('holidays_taxon_idx').on(t.taxonId),
    index('holidays_article_idx').on(t.articleId),
    check('holidays_name_not_blank', sql`btrim(${t.name}) <> ''`),
  ],
);
export type Holiday = typeof holidays.$inferSelect;

/** Names and texts of holidays in other languages (ADR-13). */
export const holidayTranslations = pgTable(
  'holiday_translations',
  {
    holidayId: uuid('holiday_id')
      .notNull()
      .references(() => holidays.id, { onDelete: 'cascade' }),
    locale: varchar('locale', { length: 35 }).notNull(),
    name: varchar('name', { length: 100 }),
    description: varchar('description', { length: 300 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.holidayId, t.locale] })],
);
