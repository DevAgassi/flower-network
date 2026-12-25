import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, isNull, lt, lte, sql } from 'drizzle-orm';
import { DATABASE, type Database } from '../database/database.module.js';
import { ContentLocales } from '../i18n/content-locales.js';
import {
  blocksForVisitor,
  mediaIdsOf,
  type PageVersions,
  type StorefrontBlock,
} from './content-blocks.js';
import { ContentMediaService } from './content-media.service.js';
import { contentPages, contentRevisions } from './content.schema.js';

/** A page as visitors see it. */
export interface LivePage {
  slug: string;
  title: string;
  seoTitle: string | null;
  seoDescription: string | null;
  blocks: StorefrontBlock[];
  /** Language of the content; null for the default version. */
  locale: string | null;
  /** Languages with a version of their own. */
  locales: string[];
  updatedAt: Date;
}

export type LivePageEntry = Pick<LivePage, 'slug' | 'locales' | 'updatedAt'>;

/** The time of a revision has come and nobody withdrew it; the highest number of these is live. */
const live = and(
  isNull(contentRevisions.withdrawnAt),
  lte(contentRevisions.publishAt, sql`now()`),
);

/**
 * What visitors read of the content pages (CNT-01). A schedule is a condition
 * of this read, so a page opens at its time without a job.
 */
@Injectable()
export class LivePagesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly contentLocales: ContentLocales,
    private readonly media: ContentMediaService,
  ) {}

  async get(slug: string, tag?: string): Promise<LivePage> {
    const [row] = await this.db
      .select({
        content: contentRevisions.content,
        publishAt: contentRevisions.publishAt,
      })
      .from(contentPages)
      .innerJoin(contentRevisions, eq(contentRevisions.pageId, contentPages.id))
      .where(and(eq(contentPages.slug, slug), live))
      .orderBy(desc(contentRevisions.number))
      .limit(1);
    if (!row) throw new NotFoundException('Page not found');
    return this.view(
      { slug, content: row.content, updatedAt: row.publishAt },
      tag,
    );
  }

  /** One edition of a page in the language of `tag`, or its default version. */
  async view(
    edition: { slug: string; content: PageVersions; updatedAt: Date },
    tag?: string,
  ): Promise<LivePage> {
    const { slug, updatedAt } = edition;
    const { base, translations } = edition.content;
    const wanted = this.contentLocales.resolve(tag);
    const locale = wanted !== null && translations[wanted] ? wanted : null;
    const { title, seoTitle, seoDescription, blocks } =
      locale === null ? base : translations[locale];
    const photos = await this.media.byIds(mediaIdsOf({ ...base, blocks }));
    return {
      slug,
      title,
      seoTitle,
      seoDescription,
      blocks: blocksForVisitor(blocks, photos),
      locale,
      locales: this.deployed(Object.keys(translations)),
      updatedAt,
    };
  }

  /** Every live page for the sitemap, newest page first. */
  async list(query: {
    limit: number;
    cursor?: string;
  }): Promise<{ items: LivePageEntry[]; nextCursor: string | null }> {
    const rows = await this.db
      .selectDistinctOn([contentRevisions.pageId], {
        id: contentRevisions.pageId,
        slug: contentPages.slug,
        locales: sql<
          string[]
        >`array(select jsonb_object_keys(${contentRevisions.content}->'translations'))`,
        updatedAt: contentRevisions.publishAt,
      })
      .from(contentRevisions)
      .innerJoin(contentPages, eq(contentPages.id, contentRevisions.pageId))
      .where(
        and(
          live,
          query.cursor ? lt(contentRevisions.pageId, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(contentRevisions.pageId), desc(contentRevisions.number))
      .limit(query.limit + 1);
    const items = rows.slice(0, query.limit);
    return {
      items: items.map(({ slug, locales, updatedAt }) => ({
        slug,
        locales: this.deployed(locales),
        updatedAt,
      })),
      nextCursor: rows.length > query.limit ? (items.at(-1)?.id ?? null) : null,
    };
  }

  /** In the order of LOCALES; a stored language that is no longer deployed is left out. */
  private deployed(stored: readonly string[]): string[] {
    return this.contentLocales.locales.filter((tag) => stored.includes(tag));
  }
}
