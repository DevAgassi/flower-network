import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { ContentKind } from '../content/content.schema.js';
import {
  createContentPageRequestSchema,
  publishRequestSchema,
  saveDraftRequestSchema,
} from '../content/content.contract.js';
import type { ContentPage } from '../content/content.schema.js';
import { inLanguages, type Languages } from '../content/ready-texts.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import type { SeedServices } from './services.js';

/** What the pages, articles and news of the seed are written with. */
export interface ContentSeedContext {
  author: AuthenticatedUser;
  /** The main language of the network and those the texts are translated to. */
  languages: Languages;
  /** Taxon path (`flowers.roses`, `occasion.love`) -> taxon id. */
  taxons: ReadonlyMap<string, string>;
  /** Taxon path -> ids of its active products. */
  products: ReadonlyMap<string, readonly string[]>;
  /** A photo for the page `slug`, best of a product of the taxon. */
  photo: (slug: string, taxon: string) => Promise<Buffer>;
}

/** A text in both languages of the demo content. */
export interface SeedTexts<T> {
  uk: T;
  en: T;
  /** Written in the main language only: the others show it with a note. */
  mainOnly?: true;
}

type DraftContent = z.input<typeof saveDraftRequestSchema>['content'];

/** The text of each version: the main one (`null`) first, then the translations. */
export function versionsOf<T>(
  { uk, en, mainOnly }: SeedTexts<T>,
  languages: Languages,
): [string | null, T][] {
  const { base, translations } = inLanguages({ uk, en }, languages);
  return [[null, base], ...(mainOnly ? [] : Object.entries(translations))];
}

/** Addresses of the pages of a kind, drafts included. */
export async function contentSlugs(
  { contentPages }: SeedServices,
  kind: ContentKind,
): Promise<Map<string, string>> {
  const slugs = new Map<string, string>();
  let cursor: string | undefined;
  do {
    const { items, nextCursor } = await contentPages.list({
      kind,
      limit: 100,
      cursor,
    });
    for (const { page } of items) slugs.set(page.slug, page.id);
    cursor = nextCursor ?? undefined;
  } while (cursor);
  return slugs;
}

/** Creates a page as the author, with an empty draft (or that of the template). */
export async function createPage(
  { contentPages }: SeedServices,
  { author }: ContentSeedContext,
  input: z.input<typeof createContentPageRequestSchema>,
): Promise<ContentPage> {
  const { page } = await contentPages.create(
    author,
    createContentPageRequestSchema.parse(input),
  );
  return page;
}

/** Writes each version of the draft; returns the page with its last version number. */
export async function saveVersions(
  { contentPages }: SeedServices,
  { author }: ContentSeedContext,
  page: ContentPage,
  versions: readonly (readonly [string | null, DraftContent])[],
): Promise<ContentPage> {
  let saved = page;
  for (const [locale, content] of versions) {
    ({ page: saved } = await contentPages.saveDraft(
      author,
      page.id,
      locale,
      saveDraftRequestSchema.parse({ version: saved.draftVersion, content }),
    ));
  }
  return saved;
}

/** Publishes the draft now, or at `publishAt`. */
export async function publishPage(
  { contentPages }: SeedServices,
  { author }: ContentSeedContext,
  page: ContentPage,
  publishAt?: Date,
): Promise<void> {
  await contentPages.publish(
    author,
    page.id,
    publishRequestSchema.parse({
      version: page.draftVersion,
      ...(publishAt && { publishAt: publishAt.toISOString() }),
    }),
  );
}

export interface ArticleText {
  title: string;
  summary: string;
  /** Markdown. */
  body: string;
}

/** An article or a news item of one block of text. */
export function articleContent(
  { title, summary, body }: ArticleText,
  coverId: string | null,
): DraftContent {
  return {
    title,
    seoTitle: null,
    seoDescription: null,
    summary,
    coverId,
    blocks: [{ type: 'text', id: randomUUID(), title: null, body }],
  };
}

/** The id stored under the key; the seed names only what it created itself. */
export function idOf(ids: ReadonlyMap<string, string>, key: string): string {
  const id = ids.get(key);
  if (!id) throw new Error(`The seed has no ${key}`);
  return id;
}
