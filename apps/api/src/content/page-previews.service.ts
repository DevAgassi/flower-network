import { createHash, randomBytes } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { AppConfigService } from '../config/app-config.module.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { ContentLocales } from '../i18n/content-locales.js';
import { REDIS } from '../redis/redis.module.js';
import { contentPages } from './content.schema.js';
import { type LivePage, LivePagesService } from './live-pages.service.js';

/** How long a preview link works. */
export const PREVIEW_TTL_SECONDS = 24 * 60 * 60;

/** `content-preview:<sha256(token)>`; the token itself is never stored. */
export const previewKey = (token: string): string =>
  `content-preview:${createHash('sha256').update(token).digest('hex')}`;

/**
 * Links that show the draft of one page on the storefront (CNT-02). The token
 * is 256 random bits, so whoever has it was given it; it opens that draft for
 * reading and nothing else. The draft is read at every visit: a reload shows
 * the last save.
 */
@Injectable()
export class PagePreviewsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly config: AppConfigService,
    private readonly locales: ContentLocales,
    private readonly pages: LivePagesService,
  ) {}

  async create(
    pageId: string,
    tag: string,
  ): Promise<{ url: string; expiresAt: Date }> {
    const locale = this.locales.exact(tag);
    const base = this.config.get('STOREFRONT_URL', { infer: true });
    if (!base) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        message: 'STOREFRONT_URL is not set, so a link cannot be made',
        code: 'storefront_url_missing',
      });
    }
    await this.find(pageId);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + PREVIEW_TTL_SECONDS * 1000);
    await this.redis.set(previewKey(token), pageId, 'EX', PREVIEW_TTL_SECONDS);
    return { url: `${base}/${locale}/preview/${token}`, expiresAt };
  }

  /** The draft as visitors would see it, unfinished blocks included. */
  async open(token: string, tag?: string): Promise<LivePage> {
    const pageId = await this.redis.get(previewKey(token));
    if (!pageId) throw new NotFoundException('Page not found');
    const { slug, draft, updatedAt } = await this.find(pageId);
    return this.pages.view({ slug, content: draft, updatedAt }, tag);
  }

  private async find(id: string) {
    const [page] = await this.db
      .select({
        slug: contentPages.slug,
        draft: contentPages.draft,
        updatedAt: contentPages.updatedAt,
      })
      .from(contentPages)
      .where(eq(contentPages.id, id));
    if (!page) throw new NotFoundException('Page not found');
    return page;
  }
}
