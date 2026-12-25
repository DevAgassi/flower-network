import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
import { DATABASE, type Database } from '../database/database.module.js';
import { ContentLocales } from '../i18n/content-locales.js';
import {
  localizedColumn,
  translationJoin,
} from '../i18n/content-translations.js';
import { ArticleLinksService } from './article-links.service.js';
import { TOPIC_TRANSLATIONS } from './content-topics.service.js';
import {
  contentPageProducts,
  contentPages,
  contentPageTags,
  contentPageTaxons,
  contentTopics,
  contentTopicTranslations,
} from './content.schema.js';
import { type LiveCard, LiveCardsService } from './live-cards.service.js';
import { type LivePage, LivePagesService } from './live-pages.service.js';

export interface TopicLink {
  slug: string;
  name: string;
}

/** A topic with the number of its live articles. */
export interface LiveTopic extends TopicLink {
  articles: number;
}

export interface ArticleCard extends LiveCard {
  rubric: TopicLink;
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
 * What visitors read of the articles (CNT-04).
 */
@Injectable()
export class LiveArticlesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly contentLocales: ContentLocales,
    private readonly cards: LiveCardsService,
    private readonly pages: LivePagesService,
    private readonly links: ArticleLinksService,
  ) {}

  async list(
    query: ArticlesQuery,
  ): Promise<{ items: ArticleCard[]; nextCursor: string | null }> {
    const dates = this.cards.dates();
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
          this.cards.after(dates, query.cursor),
        ),
      )
      .orderBy(...this.cards.order(dates))
      .limit(query.limit + 1);
    return this.cards.page(rows, query.limit, locale);
  }

  async get(slug: string, tag?: string): Promise<LiveArticle> {
    const edition = await this.pages.edition('article', slug);
    const { pageId } = edition;
    const dates = this.cards.dates();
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
    const dates = this.cards.dates();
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
}
