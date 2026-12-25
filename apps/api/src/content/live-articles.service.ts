import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DATABASE, type Database } from '../database/database.module.js';
import { ContentLocales } from '../i18n/content-locales.js';
import {
  localizedColumn,
  translationJoin,
} from '../i18n/content-translations.js';
import { articleCursor, parseArticleCursor } from './article-cursor.js';
import { ArticleLinksService } from './article-links.service.js';
import { type ContentPhoto, photoFor } from './content-blocks.js';
import { ContentMediaService } from './content-media.service.js';
import { TOPIC_TRANSLATIONS } from './content-topics.service.js';
import {
  contentPageProducts,
  contentPages,
  contentPageTags,
  contentPageTaxons,
  contentRevisions,
  contentTopics,
  contentTopicTranslations,
} from './content.schema.js';
import { live, type LivePage, LivePagesService } from './live-pages.service.js';

export interface TopicLink {
  slug: string;
  name: string;
}

/** A topic with the number of its live articles. */
export interface LiveTopic extends TopicLink {
  articles: number;
}

export interface ArticleCard {
  slug: string;
  title: string;
  summary: string | null;
  cover: ContentPhoto | null;
  rubric: TopicLink;
  /** When it first became live. */
  publishedAt: Date;
  /** When what visitors see now became live. */
  updatedAt: Date;
  locale: string | null;
  locales: string[];
}

export interface LiveArticle extends LivePage {
  publishedAt: Date;
  rubric: TopicLink;
  tags: TopicLink[];
  taxonIds: string[];
  productIds: string[];
}

export interface ArticlesQuery {
  locale?: string;
  limit: number;
  /** Matches `ARTICLE_CURSOR`. */
  cursor?: string;
  /** Addresses of topics; an unknown one finds nothing. */
  rubric?: string;
  tag?: string;
  taxonId?: string;
  productId?: string;
}

/**
 * What visitors read of the articles (CNT-04). The order is by the time an
 * article first became live, so a correction does not lift an old one.
 */
@Injectable()
export class LiveArticlesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly contentLocales: ContentLocales,
    private readonly media: ContentMediaService,
    private readonly pages: LivePagesService,
    private readonly links: ArticleLinksService,
  ) {}

  async list(
    query: ArticlesQuery,
  ): Promise<{ items: ArticleCard[]; nextCursor: string | null }> {
    const dates = this.dates();
    const after = query.cursor ? parseArticleCursor(query.cursor) : null;
    const locale = this.contentLocales.resolve(query.locale);
    const rows = await this.db
      .select({
        id: contentPages.id,
        slug: contentPages.slug,
        publishedAt: dates.publishedAt,
        rubric: { slug: contentTopics.slug, name: this.topicName() },
      })
      .from(contentPages)
      .innerJoin(dates, eq(dates.pageId, contentPages.id))
      .innerJoin(contentTopics, eq(contentTopics.id, contentPages.rubricId))
      .leftJoin(
        contentTopicTranslations,
        translationJoin(TOPIC_TRANSLATIONS, contentTopics.id, locale),
      )
      .where(
        and(
          eq(contentPages.kind, 'article'),
          query.rubric ? eq(contentTopics.slug, query.rubric) : undefined,
          this.linked(query),
          after
            ? sql`(${dates.publishedAt}, ${contentPages.id}) < (${after.publishedAt.toISOString()}::timestamptz, ${after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(dates.publishedAt), desc(contentPages.id))
      .limit(query.limit + 1);
    const items = rows.slice(0, query.limit);
    const last = items.at(-1);
    const editions = await this.editions(
      items.map(({ id }) => id),
      locale,
    );
    return {
      // One taken down between the two reads is left out.
      items: items.flatMap(({ id, ...item }) => {
        const edition = editions.get(id);
        return edition ? { ...item, ...edition } : [];
      }),
      nextCursor:
        rows.length > query.limit && last
          ? articleCursor(last.publishedAt, last.id)
          : null,
    };
  }

  /** Whether the blog has anything to show. */
  async any(): Promise<boolean> {
    const [row] = await this.db
      .select({ id: contentPages.id })
      .from(contentPages)
      .innerJoin(contentRevisions, eq(contentRevisions.pageId, contentPages.id))
      .where(and(eq(contentPages.kind, 'article'), live))
      .limit(1);
    return !!row;
  }

  /** Addresses and titles of the live ones among these articles, for links. */
  async titles(
    ids: readonly string[],
    locale: string | null,
  ): Promise<Map<string, { slug: string; title: string }>> {
    if (!ids.length) return new Map();
    const [rows, editions] = await Promise.all([
      this.db
        .select({ id: contentPages.id, slug: contentPages.slug })
        .from(contentPages)
        .where(inArray(contentPages.id, [...ids])),
      this.editions(ids, locale),
    ]);
    return new Map(
      rows.flatMap(({ id, slug }) => {
        const edition = editions.get(id);
        return edition ? [[id, { slug, title: edition.title }] as const] : [];
      }),
    );
  }

  async get(slug: string, tag?: string): Promise<LiveArticle> {
    const edition = await this.pages.edition('article', slug);
    const { pageId } = edition;
    const dates = this.dates();
    const locale = this.contentLocales.resolve(tag);
    const [page, [facts], tags, links] = await Promise.all([
      this.pages.view(edition, tag),
      this.db
        .select({
          publishedAt: dates.publishedAt,
          rubric: { slug: contentTopics.slug, name: this.topicName() },
        })
        .from(contentPages)
        .leftJoin(dates, eq(dates.pageId, contentPages.id))
        .innerJoin(contentTopics, eq(contentTopics.id, contentPages.rubricId))
        .leftJoin(
          contentTopicTranslations,
          translationJoin(TOPIC_TRANSLATIONS, contentTopics.id, locale),
        )
        .where(eq(contentPages.id, pageId)),
      this.db
        .select({ slug: contentTopics.slug, name: this.topicName() })
        .from(contentPageTags)
        .innerJoin(contentTopics, eq(contentTopics.id, contentPageTags.topicId))
        .leftJoin(
          contentTopicTranslations,
          translationJoin(TOPIC_TRANSLATIONS, contentTopics.id, locale),
        )
        .where(eq(contentPageTags.pageId, pageId))
        .orderBy(asc(contentTopics.position), asc(contentTopics.slug)),
      this.links.of(pageId),
    ]);
    if (!facts) throw new NotFoundException('Page not found');
    return {
      ...page,
      // Null when it was taken down since the first read.
      publishedAt: facts.publishedAt ?? edition.updatedAt,
      rubric: facts.rubric,
      tags,
      taxonIds: links.taxonIds,
      productIds: links.products.map(({ id }) => id),
    };
  }

  /** Rubrics and tags with live articles, in their order. */
  async topics(tag?: string): Promise<{
    rubrics: LiveTopic[];
    tags: LiveTopic[];
  }> {
    const locale = this.contentLocales.resolve(tag);
    const [rubrics, tags] = await Promise.all([
      this.countedTopics('rubric', locale),
      this.countedTopics('tag', locale),
    ]);
    return { rubrics, tags };
  }

  private async countedTopics(
    kind: 'rubric' | 'tag',
    locale: string | null,
  ): Promise<LiveTopic[]> {
    const dates = this.dates();
    // Aliases are read without the table: they must be unlike any column of the joins.
    const placed =
      kind === 'rubric'
        ? this.db
            .select({
              topicId: sql<string>`${contentPages.rubricId}`.as(
                'placed_topic_id',
              ),
              pageId: sql<string>`${contentPages.id}`.as('placed_page_id'),
            })
            .from(contentPages)
            .where(eq(contentPages.kind, 'article'))
            .as('placed')
        : this.db
            .select({
              topicId: sql<string>`${contentPageTags.topicId}`.as(
                'placed_topic_id',
              ),
              pageId: sql<string>`${contentPageTags.pageId}`.as(
                'placed_page_id',
              ),
            })
            .from(contentPageTags)
            .as('placed');
    const name = this.topicName();
    return this.db
      .select({ slug: contentTopics.slug, name, articles: count() })
      .from(contentTopics)
      .innerJoin(placed, eq(placed.topicId, contentTopics.id))
      .innerJoin(dates, eq(dates.pageId, placed.pageId))
      .leftJoin(
        contentTopicTranslations,
        translationJoin(TOPIC_TRANSLATIONS, contentTopics.id, locale),
      )
      .where(eq(contentTopics.kind, kind))
      .groupBy(contentTopics.id, contentTopicTranslations.name)
      .orderBy(asc(contentTopics.position), asc(name), asc(contentTopics.id));
  }

  /**
   * Pages that are live now, with the time each first became live: a revision
   * that was withdrawn before its time does not count.
   */
  private dates() {
    return this.db
      .select({
        pageId: contentRevisions.pageId,
        publishedAt:
          sql<Date>`date_trunc('milliseconds', min(${contentRevisions.publishAt}))`
            .mapWith(contentRevisions.publishAt)
            .as('published_at'),
      })
      .from(contentRevisions)
      .where(
        sql`${contentRevisions.publishAt} <= coalesce(${contentRevisions.withdrawnAt}, now())`,
      )
      .groupBy(contentRevisions.pageId)
      .having(sql`bool_or(${isNull(contentRevisions.withdrawnAt)})`)
      .as('dates');
  }

  private topicName() {
    return localizedColumn<string>(
      contentTopicTranslations.name,
      contentTopics.name,
    );
  }

  private linked({ tag, taxonId, productId }: ArticlesQuery) {
    return and(
      tag
        ? inArray(
            contentPages.id,
            this.db
              .select({ pageId: contentPageTags.pageId })
              .from(contentPageTags)
              .innerJoin(
                contentTopics,
                eq(contentTopics.id, contentPageTags.topicId),
              )
              .where(eq(contentTopics.slug, tag)),
          )
        : undefined,
      taxonId
        ? inArray(
            contentPages.id,
            this.db
              .select({ pageId: contentPageTaxons.pageId })
              .from(contentPageTaxons)
              .where(eq(contentPageTaxons.taxonId, taxonId)),
          )
        : undefined,
      productId
        ? inArray(
            contentPages.id,
            this.db
              .select({ pageId: contentPageProducts.pageId })
              .from(contentPageProducts)
              .where(eq(contentPageProducts.productId, productId)),
          )
        : undefined,
    );
  }

  /** What the cards of these articles show; only the texts of a card are read, not the blocks. */
  private async editions(ids: readonly string[], locale: string | null) {
    type Shown = Omit<ArticleCard, 'slug' | 'rubric' | 'publishedAt'>;
    if (!ids.length) return new Map<string, Shown>();
    const own = sql`${contentRevisions.content}->'translations'->${locale}::text`;
    const version = sql`coalesce(${own}, ${contentRevisions.content}->'base')`;
    const rows = await this.db
      .selectDistinctOn([contentRevisions.pageId], {
        pageId: contentRevisions.pageId,
        title: sql<string>`${version}->>'title'`,
        summary: sql<string | null>`${version}->>'summary'`,
        coverId: sql<string | null>`${version}->>'coverId'`,
        translated: sql<boolean>`(${own}) is not null`,
        locales: sql<
          string[]
        >`array(select jsonb_object_keys(${contentRevisions.content}->'translations'))`,
        updatedAt: contentRevisions.publishAt,
      })
      .from(contentRevisions)
      .where(and(inArray(contentRevisions.pageId, [...ids]), live))
      .orderBy(contentRevisions.pageId, desc(contentRevisions.number));
    const photos = await this.media.byIds(
      rows.flatMap(({ coverId }) => coverId ?? []),
    );
    return new Map(
      rows.map(({ pageId, coverId, translated, locales, ...row }) => [
        pageId,
        {
          ...row,
          cover: photoFor(photos, coverId),
          locale: translated ? locale : null,
          locales: this.pages.deployed(locales),
        } satisfies Shown,
      ]),
    );
  }
}
