import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { DATABASE, type Database } from '../database/database.module.js';
import { articleCursor, parseArticleCursor } from './article-cursor.js';
import { type ContentPhoto, photoFor } from './content-blocks.js';
import { ContentMediaService } from './content-media.service.js';
import {
  type ContentKind,
  contentPages,
  contentRevisions,
} from './content.schema.js';
import { live, LivePagesService } from './live-pages.service.js';

/** What a list shows of an article (CNT-04) or of news (CNT-06). */
export interface LiveCard {
  slug: string;
  title: string;
  summary: string | null;
  cover: ContentPhoto | null;
  /** When it first became live. */
  publishedAt: Date;
  /** When what visitors see now became live. */
  updatedAt: Date;
  locale: string | null;
  locales: string[];
}

type Edition = Omit<LiveCard, 'slug' | 'publishedAt'>;

/**
 * Lists of what is live, the newest first. The order is by the time something
 * first became live, so a correction does not lift an old one.
 */
@Injectable()
export class LiveCardsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly media: ContentMediaService,
    private readonly pages: LivePagesService,
  ) {}

  /**
   * Pages that are live now, with the time each first became live: a revision
   * that was withdrawn before its time does not count. To be joined by a
   * list, which orders by `order` and continues from `after`.
   */
  dates() {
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

  order(dates: LiveDates): SQL[] {
    return [desc(dates.publishedAt), desc(contentPages.id)];
  }

  /** Only what follows the cursor in this order; it matches `ARTICLE_CURSOR`. */
  after(dates: LiveDates, cursor: string | undefined): SQL | undefined {
    if (!cursor) return undefined;
    const { publishedAt, id } = parseArticleCursor(cursor);
    return sql`(${dates.publishedAt}, ${contentPages.id}) < (${publishedAt.toISOString()}::timestamptz, ${id}::uuid)`;
  }

  /** Cards of the rows of one page of a list; `rows` has one more when there is a next page. */
  async page<T extends { id: string; slug: string; publishedAt: Date }>(
    rows: readonly T[],
    limit: number,
    locale: string | null,
  ): Promise<{
    items: (Omit<T, 'id'> & Edition)[];
    nextCursor: string | null;
  }> {
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    const editions = await this.editions(
      items.map(({ id }) => id),
      locale,
    );
    return {
      // One taken down between the two reads is left out.
      items: items.flatMap(({ id, ...item }) => {
        const edition = editions.get(id);
        return edition ? [{ ...item, ...edition }] : [];
      }),
      nextCursor:
        rows.length > limit && last
          ? articleCursor(last.publishedAt, last.id)
          : null,
    };
  }

  /** Whether visitors have anything of this kind to see. */
  async any(kind: ContentKind): Promise<boolean> {
    const [row] = await this.db
      .select({ id: contentPages.id })
      .from(contentPages)
      .innerJoin(contentRevisions, eq(contentRevisions.pageId, contentPages.id))
      .where(and(eq(contentPages.kind, kind), live))
      .limit(1);
    return !!row;
  }

  /** Addresses and titles of the live ones among these, for links. */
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

  /** Only the texts of a card are read, not the blocks. */
  private async editions(
    ids: readonly string[],
    locale: string | null,
  ): Promise<Map<string, Edition>> {
    if (!ids.length) return new Map();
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
        },
      ]),
    );
  }
}

type LiveDates = ReturnType<LiveCardsService['dates']>;
