import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DATABASE, type Database } from '../database/database.module.js';
import { ContentLocales } from '../i18n/content-locales.js';
import { contentPages } from './content.schema.js';
import { type LiveCard, LiveCardsService } from './live-cards.service.js';
import { type LivePage, LivePagesService } from './live-pages.service.js';

/** What visitors read of the news of the network (CNT-06). */
@Injectable()
export class LiveNewsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly contentLocales: ContentLocales,
    private readonly cards: LiveCardsService,
    private readonly pages: LivePagesService,
  ) {}

  async list(query: {
    locale?: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: LiveCard[]; nextCursor: string | null }> {
    const dates = this.cards.dates();
    const rows = await this.db
      .select({
        id: contentPages.id,
        slug: contentPages.slug,
        publishedAt: dates.publishedAt,
      })
      .from(contentPages)
      .innerJoin(dates, eq(dates.pageId, contentPages.id))
      .where(
        and(
          eq(contentPages.kind, 'news'),
          this.cards.after(dates, query.cursor),
        ),
      )
      .orderBy(...this.cards.order(dates))
      .limit(query.limit + 1);
    return this.cards.page(
      rows,
      query.limit,
      this.contentLocales.resolve(query.locale),
    );
  }

  async get(
    slug: string,
    tag?: string,
  ): Promise<LivePage & { publishedAt: Date }> {
    const edition = await this.pages.edition('news', slug);
    const dates = this.cards.dates();
    const [page, [first]] = await Promise.all([
      this.pages.view(edition, tag),
      this.db.select().from(dates).where(eq(dates.pageId, edition.pageId)),
    ]);
    // Absent when it was taken down since the first read.
    return { ...page, publishedAt: first?.publishedAt ?? edition.updatedAt };
  }
}
