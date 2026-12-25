import { pickDefaultLocale } from '@flower/i18n';
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, lt, max, sql } from 'drizzle-orm';
import { CatalogService } from '../catalog/catalog.service.js';
import { AppConfigService } from '../config/app-config.module.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { ContentLocales } from '../i18n/content-locales.js';
import { toPage } from '../openapi/pagination.contract.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  type ArticleLinks,
  type ArticleLinksChange,
  ArticleLinksService,
} from './article-links.service.js';
import {
  mediaIdsOf,
  type PageContent,
  pageProblems,
  type PageVersions,
  taxonIdsOf,
  versionsOf,
} from './content-blocks.js';
import {
  badRequest,
  conflict,
  isBrokenLink,
  isDuplicate,
} from './content-errors.js';
import {
  ContentMediaService,
  type MediaView,
} from './content-media.service.js';
import { ContentTopicsService } from './content-topics.service.js';
import { pageSlugSchema } from './content.contract.js';
import {
  type ContentKind,
  type ContentPage,
  contentMedia,
  contentPages,
  contentRevisions,
} from './content.schema.js';
import { draftFrom, type PageTemplate } from './page-templates.js';

const EMPTY_DRAFT: PageVersions = {
  base: { title: '', seoTitle: null, seoDescription: null, blocks: [] },
  translations: {},
};

/** Longest time a revision may wait. */
const MAX_WAIT_MS = 366 * 24 * 60 * 60 * 1000;

export interface RevisionView {
  number: number;
  publishAt: Date;
  draftVersion: number;
}

/** A page with what visitors see now and what waits for its time. */
export interface PageSummary {
  page: ContentPage;
  live: RevisionView | null;
  scheduled: RevisionView | null;
}

export interface PageView extends PageSummary {
  media: MediaView[];
  slugLocked: boolean;
  /** Null for anything but an article. */
  links: ArticleLinks | null;
}

type User = Pick<AuthenticatedUser, 'id'>;

const notWithdrawn = isNull(contentRevisions.withdrawnAt);

/**
 * Pages staff write (CNT-01): the draft, its languages, publishing now or at
 * a time. Every write locks the page row first, so a revision is always a
 * copy of the draft its author saw and at most one revision waits.
 */
@Injectable()
export class ContentPagesService {
  private readonly logger = new Logger(ContentPagesService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly locales: ContentLocales,
    private readonly catalog: CatalogService,
    private readonly media: ContentMediaService,
    private readonly settings: SettingsService,
    private readonly config: AppConfigService,
    private readonly topics: ContentTopicsService,
    private readonly links: ArticleLinksService,
  ) {}

  async list(query: {
    kind: ContentKind;
    limit: number;
    cursor?: string;
  }): Promise<{ items: PageSummary[]; nextCursor: string | null }> {
    const rows = await this.db
      .select()
      .from(contentPages)
      .where(
        and(
          eq(contentPages.kind, query.kind),
          query.cursor ? lt(contentPages.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(contentPages.id))
      .limit(query.limit + 1);
    const { items, nextCursor } = toPage(rows, query.limit);
    return { items: await this.withRevisions(items), nextCursor };
  }

  async get(id: string): Promise<PageView> {
    const page = await this.find(id);
    const [[summary], media, slugLocked, links] = await Promise.all([
      this.withRevisions([page]),
      this.media.ofPage(id),
      this.wasLive(this.db, id),
      page.kind === 'article' ? this.links.of(id) : null,
    ]);
    return { ...summary, media, slugLocked, links };
  }

  async create(
    user: User,
    input: {
      kind?: ContentKind;
      slug: string;
      title: string;
      /** Required for an article. */
      rubricId?: string;
      template?: PageTemplate;
    },
  ): Promise<PageView> {
    const { kind = 'page', slug, title, rubricId, template } = input;
    assertSlug(kind, slug);
    if (template && kind !== 'page') {
      throw badRequest('wrong_kind', 'Only a page starts from a template');
    }
    if (kind === 'article') await this.assertRubric(this.db, rubricId);
    else if (rubricId) throw onlyArticles();
    const draft = template ? await this.draftOf(template) : EMPTY_DRAFT;
    const [page] = await this.db
      .insert(contentPages)
      .values({
        kind,
        slug,
        rubricId,
        draft: { ...draft, base: { ...draft.base, title } },
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning()
      .catch(refused);
    this.logger.log(`Content ${kind} ${page.id} created`);
    return this.get(page.id);
  }

  /**
   * What is not a part of the draft: the address, permanent once visitors
   * could open it (links to it must keep working), the place in the footer,
   * and what an article is linked with.
   */
  async update(
    user: User,
    id: string,
    changes: {
      slug?: string;
      footerPosition?: number | null;
      rubricId?: string;
    } & ArticleLinksChange,
  ): Promise<PageView> {
    const { tagIds, taxonIds, productIds } = changes;
    await this.db
      .transaction(async (tx) => {
        const page = await this.lock(tx, id);
        const {
          slug = page.slug,
          footerPosition = page.footerPosition,
          rubricId = page.rubricId,
        } = changes;
        if (page.slug !== slug) {
          assertSlug(page.kind, slug);
          if (await this.wasLive(tx, id)) {
            throw conflict(
              'slug_locked',
              'The page has been published: its address cannot change',
            );
          }
        }
        if (footerPosition !== null && page.kind !== 'page') {
          throw badRequest('wrong_kind', 'Only a page can be in the footer');
        }
        if (page.kind === 'article') {
          if (changes.rubricId) await this.assertRubric(tx, changes.rubricId);
          await this.links.replace(tx, id, { tagIds, taxonIds, productIds });
        } else if (changes.rubricId || tagIds || taxonIds || productIds) {
          throw onlyArticles();
        }
        await tx
          .update(contentPages)
          .set({ slug, footerPosition, rubricId, updatedBy: user.id })
          .where(eq(contentPages.id, id));
      })
      .catch(refused);
    return this.get(id);
  }

  private async assertRubric(
    db: Database | Transaction,
    rubricId: string | undefined,
  ): Promise<void> {
    if (!rubricId) {
      throw badRequest('rubric_required', 'An article needs a rubric');
    }
    const known = await this.topics.existing('rubric', [rubricId], db);
    if (!known.has(rubricId)) {
      throw badRequest('unknown_rubric', `Not a rubric: ${rubricId}`);
    }
  }

  /** The text of a template in the main language of the network and the others it has. */
  private async draftOf(template: PageTemplate): Promise<PageVersions> {
    const { locales } = this.locales;
    const { defaultLocale } = await this.settings.read();
    const main = pickDefaultLocale(
      defaultLocale,
      locales,
      this.config.get('DEFAULT_LOCALE', { infer: true }),
    );
    return draftFrom(
      template,
      main,
      locales.filter((locale) => locale !== main),
    );
  }

  /** Saves a whole version: the default one, or that of a language. */
  async saveDraft(
    user: User,
    id: string,
    locale: string | null,
    input: { version: number; content: PageContent },
  ): Promise<PageView> {
    const { version, content } = input;
    const tag = locale === null ? null : this.locales.exact(locale);
    await this.changeDraft(user, id, version, async (tx, draft) => {
      await this.assertOwnMedia(tx, id, content);
      return tag === null
        ? { ...draft, base: content }
        : {
            ...draft,
            translations: { ...draft.translations, [tag]: content },
          };
    });
    return this.get(id);
  }

  /** Any stored language can go, also one that is no longer in LOCALES. */
  async removeTranslation(
    user: User,
    id: string,
    locale: string,
    version: number,
  ): Promise<PageView> {
    await this.changeDraft(user, id, version, (_tx, draft) => {
      const tag = Object.keys(draft.translations).find(
        (key) => key.toLowerCase() === locale.toLowerCase(),
      );
      if (!tag) throw new NotFoundException('The page has no such language');
      const { [tag]: _removed, ...translations } = draft.translations;
      return Promise.resolve({ ...draft, translations });
    });
    return this.get(id);
  }

  /**
   * Makes a revision of the draft, live now or at `publishAt`. One that still
   * waits is withdrawn: it is older than this one and would replace it.
   * Repeating the call for a draft that is already live changes nothing.
   */
  async publish(
    user: User,
    id: string,
    input: { version: number; publishAt?: string },
  ): Promise<PageView> {
    const { version } = input;
    const publishAt = input.publishAt ? new Date(input.publishAt) : null;
    // Checked before the lock, because it asks the catalog. The version makes
    // it safe: the draft under the lock is this one or the call is refused.
    const page = await this.find(id);
    assertVersion(page, version);
    await this.assertReady(page);
    const number = await this.db.transaction(async (tx) => {
      const locked = await this.lock(tx, id);
      assertVersion(locked, version);
      const now = await clock(tx);
      if (publishAt) assertFuture(publishAt, now);
      const active = await tx
        .select()
        .from(contentRevisions)
        .where(and(eq(contentRevisions.pageId, id), notWithdrawn))
        .orderBy(desc(contentRevisions.number));
      const newest = active.at(0);
      const waits = active.filter((r) => r.publishAt > now);
      if (!publishAt && !waits.length && newest?.draftVersion === version) {
        return null;
      }
      await this.withdraw(
        tx,
        waits.map((r) => r.id),
        now,
      );
      const [{ last }] = await tx
        .select({ last: max(contentRevisions.number) })
        .from(contentRevisions)
        .where(eq(contentRevisions.pageId, id));
      const [row] = await tx
        .insert(contentRevisions)
        .values({
          pageId: id,
          number: (last ?? 0) + 1,
          content: locked.draft,
          draftVersion: version,
          publishAt: publishAt ?? now,
          publishedBy: user.id,
        })
        .returning({ number: contentRevisions.number });
      return row.number;
    });
    if (number !== null) {
      this.logger.log(
        `Content page ${id}: revision ${number} ${publishAt ? 'scheduled' : 'published'}`,
      );
    }
    return this.get(id);
  }

  /** Takes the page down, with the revision that waits, if any. The draft stays. */
  async unpublish(id: string): Promise<PageView> {
    const count = await this.withdrawWhere(id, () => true);
    if (count) this.logger.log(`Content page ${id} unpublished`);
    return this.get(id);
  }

  /** Cancels the revision that waits; what visitors see now stays. */
  async cancelSchedule(id: string): Promise<PageView> {
    const count = await this.withdrawWhere(
      id,
      (revision, now) => revision.publishAt > now,
    );
    if (count) this.logger.log(`Content page ${id}: schedule cancelled`);
    return this.get(id);
  }

  /** Deletes a page nobody can open, with its history and photos. */
  async remove(id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lock(tx, id);
      const [active] = await tx
        .select({ id: contentRevisions.id })
        .from(contentRevisions)
        .where(and(eq(contentRevisions.pageId, id), notWithdrawn))
        .limit(1);
      if (active) {
        throw conflict(
          'page_is_public',
          'The page is published or scheduled: unpublish it first',
        );
      }
      await this.media.removeAll(tx, id);
      await tx.delete(contentPages).where(eq(contentPages.id, id));
    });
    this.media.notify();
    this.logger.log(`Content page ${id} deleted`);
  }

  private async find(id: string): Promise<ContentPage> {
    const [page] = await this.db
      .select()
      .from(contentPages)
      .where(eq(contentPages.id, id));
    if (!page) throw new NotFoundException('Page not found');
    return page;
  }

  private async lock(tx: Transaction, id: string): Promise<ContentPage> {
    const [page] = await tx
      .select()
      .from(contentPages)
      .where(eq(contentPages.id, id))
      .for('update');
    if (!page) throw new NotFoundException('Page not found');
    return page;
  }

  /** Changes the draft under the lock when it is still the version the author saw. */
  private async changeDraft(
    user: User,
    id: string,
    version: number,
    change: (tx: Transaction, draft: PageVersions) => Promise<PageVersions>,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const page = await this.lock(tx, id);
      assertVersion(page, version);
      await tx
        .update(contentPages)
        .set({
          draft: await change(tx, page.draft),
          draftVersion: page.draftVersion + 1,
          updatedBy: user.id,
        })
        .where(eq(contentPages.id, id));
    });
  }

  /** A photo of another page may be deleted there, so a block names only photos of its own page. */
  private async assertOwnMedia(
    tx: Transaction,
    pageId: string,
    content: PageContent,
  ): Promise<void> {
    const ids = [...new Set(mediaIdsOf(content))];
    if (!ids.length) return;
    const rows = await tx
      .select({ id: contentMedia.id })
      .from(contentMedia)
      .where(
        and(eq(contentMedia.pageId, pageId), inArray(contentMedia.id, ids)),
      );
    if (rows.length === ids.length) return;
    const known = new Set(rows.map((row) => row.id));
    throw badRequest(
      'unknown_media',
      `Not photos of this page: ${ids.filter((i) => !known.has(i)).join(', ')}`,
    );
  }

  private async assertReady({ draft, kind }: ContentPage): Promise<void> {
    const versions = versionsOf(draft);
    const taxonIds = versions.flatMap(({ content }) => taxonIdsOf(content));
    const taxons = await this.catalog.existingTaxonIds([...new Set(taxonIds)]);
    const problems = versions.flatMap(({ locale, content }) =>
      pageProblems(content, taxons, kind).map((problem) => ({
        locale,
        ...problem,
      })),
    );
    if (problems.length) {
      throw conflict('page_not_ready', 'The page is not finished', {
        problems,
      });
    }
  }

  private async withdrawWhere(
    id: string,
    which: (revision: { publishAt: Date }, now: Date) => boolean,
  ): Promise<number> {
    return this.db.transaction(async (tx) => {
      await this.lock(tx, id);
      const now = await clock(tx);
      const active = await tx
        .select({
          id: contentRevisions.id,
          publishAt: contentRevisions.publishAt,
        })
        .from(contentRevisions)
        .where(and(eq(contentRevisions.pageId, id), notWithdrawn));
      const chosen = active.filter((revision) => which(revision, now));
      await this.withdraw(
        tx,
        chosen.map((revision) => revision.id),
        now,
      );
      return chosen.length;
    });
  }

  private async withdraw(
    tx: Transaction,
    revisionIds: readonly string[],
    now: Date,
  ): Promise<void> {
    if (!revisionIds.length) return;
    await tx
      .update(contentRevisions)
      .set({ withdrawnAt: now })
      .where(inArray(contentRevisions.id, [...revisionIds]));
  }

  /** Whether visitors could ever open the page: a cancelled schedule does not count. */
  private async wasLive(
    db: Database | Transaction,
    id: string,
  ): Promise<boolean> {
    const [row] = await db
      .select({ id: contentRevisions.id })
      .from(contentRevisions)
      .where(
        and(
          eq(contentRevisions.pageId, id),
          sql`${contentRevisions.publishAt} <= coalesce(${contentRevisions.withdrawnAt}, clock_timestamp())`,
        ),
      )
      .limit(1);
    return !!row;
  }

  private async withRevisions(
    pages: readonly ContentPage[],
  ): Promise<PageSummary[]> {
    if (!pages.length) return [];
    const waits = sql<boolean>`${contentRevisions.publishAt} > now()`;
    const rows = await this.db
      .selectDistinctOn([contentRevisions.pageId, waits], {
        pageId: contentRevisions.pageId,
        waits,
        number: contentRevisions.number,
        publishAt: contentRevisions.publishAt,
        draftVersion: contentRevisions.draftVersion,
      })
      .from(contentRevisions)
      .where(
        and(
          inArray(
            contentRevisions.pageId,
            pages.map((page) => page.id),
          ),
          notWithdrawn,
        ),
      )
      .orderBy(contentRevisions.pageId, waits, desc(contentRevisions.number));
    const pick = (pageId: string, waiting: boolean): RevisionView | null => {
      const row = rows.find((r) => r.pageId === pageId && r.waits === waiting);
      if (!row) return null;
      const { number, publishAt, draftVersion } = row;
      return { number, publishAt, draftVersion };
    };
    return pages.map((page) => ({
      page,
      live: pick(page.id, false),
      scheduled: pick(page.id, true),
    }));
  }
}

/** What the constraints of the database refuse, as an answer. */
function refused(error: unknown): never {
  if (isDuplicate(error)) {
    throw conflict('slug_taken', 'Another page has this address');
  }
  if (isBrokenLink(error)) {
    throw badRequest('unknown_link', 'A rubric, tag or link was just deleted');
  }
  throw error;
}

const onlyArticles = () =>
  badRequest('wrong_kind', 'Only an article has a rubric and links');

/** A page stands next to the pages of the storefront itself, so it cannot take their names. */
function assertSlug(kind: ContentKind, slug: string): void {
  if (kind === 'page' && !pageSlugSchema.safeParse(slug).success) {
    throw badRequest('reserved_slug', 'A page of the storefront has this name');
  }
}

function assertVersion(page: ContentPage, version: number): void {
  if (page.draftVersion !== version) {
    throw conflict(
      'draft_changed',
      `The draft was changed by someone else: version ${page.draftVersion}, not ${version}`,
    );
  }
}

function assertFuture(publishAt: Date, now: Date): void {
  const wait = publishAt.getTime() - now.getTime();
  if (wait > 0 && wait <= MAX_WAIT_MS) return;
  throw badRequest(
    'invalid_publish_at',
    'publishAt must be in the future, at most a year ahead',
  );
}

/**
 * The time by the database, the clock the public read compares with. Not
 * `now()`: that is when the transaction began, before it waited for the lock.
 */
async function clock(tx: Transaction): Promise<Date> {
  const result = await tx.execute<{ ms: number }>(
    sql`select floor(extract(epoch from clock_timestamp()) * 1000)::float8 as ms`,
  );
  return new Date(Number(result.rows[0].ms));
}
