import { z } from 'zod';
import type { ContentKind } from './content.schema.js';

// What a content page is made of (CNT-01). A block is one section of the
// storefront (apps/web/src/sections). Revisions keep this shape forever, so
// it only grows: a new field must be readable when it is absent from an old
// revision (docs/modules/content/README.md).

export const CONTENT_LIMITS = {
  blocks: 40,
  items: 30,
  title: 200,
  seoDescription: 300,
  line: 300,
  paragraph: 2_000,
  markdown: 30_000,
  /** One version as JSON; the API reads request bodies up to 100 kB. */
  bytes: 90_000,
} as const;

/** `jsonb` stores neither NUL nor half of a surrogate pair (`\p{Cs}`); of the control characters only tab and line ends stay. */
const storable = (value: string) =>
  !/[\p{Cc}\p{Cs}]/u.test(value.replace(/[\t\n\r]/g, ''));

/** May be empty in a draft; `pageProblems` tells what publishing needs. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(storable, 'Control characters are not allowed');

const id = z.uuid().toLowerCase();

/** A page of this site (`/products?sort=price_asc`, without the language), a site, a mail or a phone. */
const HREF =
  /^(?:|\/(?!\/)[^\s\\]*|https?:\/\/[^\s\\/][^\s\\]*|mailto:[^\s\\]+|tel:\+?[0-9]+)$/;
const href = text(500).regex(HREF, 'Not an address').meta({
  description:
    'A page of the storefront without the language (`/products`), or an `https:`, `http:`, `mailto:` or `tel:` address',
  example: '/products',
});

const link = z
  .object({ label: text(CONTENT_LIMITS.title), href })
  .nullable()
  .meta({ description: 'Null for no link' });

export const BLOCK_TONES = ['sky', 'love', 'birthday'] as const;
const tone = z.enum(BLOCK_TONES).meta({
  description: 'The coloured surface behind the photo or in its place',
});

export const STEP_DRAWINGS = [
  'fresh',
  'water',
  'bloom',
  'trim',
  'dry',
] as const;

const items = <T extends z.ZodType>(item: T) =>
  z.array(item).max(CONTENT_LIMITS.items);

const { title: TITLE, line: LINE, paragraph: PARAGRAPH } = CONTENT_LIMITS;

/** The blocks; `photo` is how a photo is named: by id for staff, by address for visitors. */
function blocksWith<P extends z.ZodRawShape>(photo: P, name: string) {
  return z
    .discriminatedUnion('type', [
      z.object({
        type: z.literal('text'),
        id,
        title: text(TITLE).nullable(),
        body: text(CONTENT_LIMITS.markdown).meta({
          description:
            'Markdown: headings, lists, bold, italic, quotes, links. HTML is shown as text; photos have blocks of their own',
        }),
      }),
      z.object({
        type: z.literal('photo'),
        id,
        ...photo,
        alt: text(LINE).nullable(),
        caption: text(LINE).nullable(),
      }),
      z.object({
        type: z.literal('banner'),
        id,
        title: text(TITLE),
        text: text(PARAGRAPH).nullable(),
        link,
        tone,
        ...photo,
        place: z.enum(['light', 'dark', 'right']).meta({
          description:
            'Where the photo is: behind the text (light or dark there), or on the right',
        }),
      }),
      z.object({
        type: z.literal('cards'),
        id,
        title: text(TITLE),
        items: items(
          z.object({
            label: text(TITLE),
            text: text(LINE).nullable(),
            href,
            tone,
            ...photo,
          }),
        ),
      }),
      z.object({
        type: z.literal('questions'),
        id,
        title: text(TITLE),
        items: items(z.object({ ask: text(LINE), answer: text(PARAGRAPH) })),
      }),
      z.object({
        type: z.literal('facts'),
        id,
        tables: z
          .array(
            z.object({
              title: text(TITLE),
              rows: items(
                z.object({
                  name: text(TITLE),
                  note: text(TITLE).nullable(),
                  value: text(LINE),
                }),
              ),
            }),
          )
          .max(2),
      }),
      z.object({
        type: z.literal('steps'),
        id,
        title: text(TITLE),
        tone,
        items: items(
          z.object({
            drawing: z.enum(STEP_DRAWINGS),
            title: text(TITLE),
            text: text(PARAGRAPH),
          }),
        ),
      }),
      z.object({
        type: z.literal('products'),
        id,
        title: text(TITLE),
        taxonId: id.nullable().meta({
          description: 'The newest products of this category are shown',
        }),
      }),
      z
        .object({ type: z.literal('stores'), id, title: text(TITLE) })
        .meta({ description: 'Active stores: address, phone, hours' }),
      z
        .object({ type: z.literal('delivery'), id, title: text(TITLE) })
        .meta({ description: 'Delivery prices: the zones of every store' }),
    ])
    .meta({ id: name });
}

export const contentPhotoSchema = z
  .object({
    url: z
      .url()
      .meta({ description: 'Anonymous public URL of the WebP image' }),
    width: z.number().int(),
    height: z.number().int(),
  })
  .meta({ id: 'ContentPhoto' });
export type ContentPhoto = z.infer<typeof contentPhotoSchema>;

/** A block as staff edit it and as it is stored. */
export const contentBlockSchema = blocksWith(
  {
    mediaId: id.nullable().meta({
      description: 'A photo uploaded to this page',
    }),
  },
  'ContentBlock',
);
export type ContentBlock = z.infer<typeof contentBlockSchema>;

/** The same block for visitors, with the address of the photo. */
export const storefrontBlockSchema = blocksWith(
  { photo: contentPhotoSchema.nullable() },
  'StorefrontContentBlock',
);
export type StorefrontBlock = z.infer<typeof storefrontBlockSchema>;

/** One language version of a page. */
export const pageContentSchema = z
  .object({
    title: text(TITLE).meta({ description: 'Heading of the page' }),
    seoTitle: text(TITLE).nullable().meta({
      description: 'Title in search results; null for the heading',
    }),
    seoDescription: text(CONTENT_LIMITS.seoDescription).nullable(),
    // Both came with articles (CNT-04): absent from the versions before them.
    summary: text(CONTENT_LIMITS.line).nullish().meta({
      description:
        'What an article or news is about, shown in lists; not for a page',
    }),
    coverId: id.nullish().meta({
      description:
        'Photo of an article or news for lists and its top; one uploaded to it',
    }),
    blocks: z.array(contentBlockSchema).max(CONTENT_LIMITS.blocks),
  })
  .meta({ id: 'PageContent' });
export type PageContent = z.infer<typeof pageContentSchema>;

/** A page in every language: the default version and those of other languages, each whole. */
export interface PageVersions {
  base: PageContent;
  translations: Record<string, PageContent>;
}

/** The versions of a page with their languages; null is the default one. */
export function versionsOf(
  page: PageVersions,
): { locale: string | null; content: PageContent }[] {
  return [
    { locale: null, content: page.base },
    ...Object.entries(page.translations).map(([locale, content]) => ({
      locale,
      content,
    })),
  ];
}

/** Ids of the photos a version shows. */
export function mediaIdsOf(content: PageContent): string[] {
  const inBlocks = content.blocks.flatMap((block) => {
    const places =
      block.type === 'cards'
        ? block.items
        : block.type === 'photo' || block.type === 'banner'
          ? [block]
          : [];
    return places.flatMap(({ mediaId }) => mediaId ?? []);
  });
  return content.coverId ? [content.coverId, ...inBlocks] : inBlocks;
}

/** Ids of the categories whose products a version shows. */
export function taxonIdsOf(content: PageContent): string[] {
  return content.blocks.flatMap((block) =>
    block.type === 'products' ? (block.taxonId ?? []) : [],
  );
}

export interface PageProblem {
  /** Field of the content: `blocks.2.items.0.answer`. */
  path: string;
  blockId: string | null;
  problem: 'empty' | 'unknown_category' | 'placeholder';
}

/** Fields a visitor would miss, by block type; a list is checked item by item. */
const REQUIRED: {
  [T in ContentBlock['type']]: (
    block: Extract<ContentBlock, { type: T }>,
  ) => Record<string, unknown>;
} = {
  text: ({ body }) => ({ body }),
  photo: ({ mediaId }) => ({ mediaId }),
  banner: ({ title, link }) => ({
    title,
    ...(link && { 'link.label': link.label, 'link.href': link.href }),
  }),
  cards: ({ title, items }) => ({
    title,
    ...eachOf('items', items, ['label', 'href']),
  }),
  questions: ({ title, items }) => ({
    title,
    ...eachOf('items', items, ['ask', 'answer']),
  }),
  facts: ({ tables }) =>
    Object.assign(
      { tables },
      ...tables.map(({ title, rows }, i) => ({
        [`tables.${i}.title`]: title,
        ...eachOf(`tables.${i}.rows`, rows, ['name', 'value']),
      })),
    ) as Record<string, unknown>,
  steps: ({ title, items }) => ({
    title,
    ...eachOf('items', items, ['title', 'text']),
  }),
  products: ({ title, taxonId }) => ({ title, taxonId }),
  stores: ({ title }) => ({ title }),
  delivery: ({ title }) => ({ title }),
};

/** The list itself and the named fields of every item, by path. */
function eachOf<T extends object>(
  path: string,
  list: readonly T[],
  fields: readonly (keyof T & string)[],
): Record<string, unknown> {
  return Object.fromEntries([
    [path, list],
    ...list.flatMap((item, i) =>
      fields.map((field) => [`${path}.${i}.${field}`, item[field]]),
    ),
  ]);
}

/** Starts a value a template leaves to check: `[[24 hours]]`. */
const PLACEHOLDER = '[[';

/** Paths of the texts under `value` that still have a placeholder. */
function placeholdersIn(value: unknown, path = ''): string[] {
  if (typeof value === 'string')
    return value.includes(PLACEHOLDER) ? [path] : [];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, inner]) =>
    placeholdersIn(inner, path ? `${path}.${key}` : key),
  );
}

const isEmpty = (value: unknown) =>
  value === null || value === '' || (Array.isArray(value) && !value.length);

/**
 * What keeps a version from being published. `taxons` holds the categories
 * that exist: a row of products of any other one would be empty.
 */
export function pageProblems(
  content: PageContent,
  taxons: ReadonlySet<string>,
  kind: ContentKind = 'page',
): PageProblem[] {
  const problems: PageProblem[] = [];
  const need = (
    values: Record<string, unknown>,
    prefix = '',
    blockId: string | null = null,
  ) => {
    for (const [path, value] of Object.entries(values)) {
      if (isEmpty(value)) {
        problems.push({ path: `${prefix}${path}`, blockId, problem: 'empty' });
      }
    }
  };
  const check = (value: object, prefix = '', blockId: string | null = null) => {
    for (const path of placeholdersIn(value)) {
      problems.push({
        path: `${prefix}${path}`,
        blockId,
        problem: 'placeholder',
      });
    }
  };
  const { blocks, ...texts } = content;
  need({ title: content.title });
  if (kind !== 'page') need({ summary: content.summary ?? null });
  if (kind === 'article') need({ coverId: content.coverId ?? null });
  need({ blocks });
  check(texts);
  for (const [i, block] of blocks.entries()) {
    check(block, `blocks.${i}.`, block.id);
    const required = REQUIRED[block.type] as (
      block: ContentBlock,
    ) => Record<string, unknown>;
    need(required(block), `blocks.${i}.`, block.id);
    if (
      block.type === 'products' &&
      block.taxonId &&
      !taxons.has(block.taxonId)
    ) {
      problems.push({
        path: `blocks.${i}.taxonId`,
        blockId: block.id,
        problem: 'unknown_category',
      });
    }
  }
  return problems;
}

/** A photo for a visitor by its id; null when there is none. */
export function photoFor(
  photos: ReadonlyMap<string, ContentPhoto>,
  mediaId: string | null | undefined,
): ContentPhoto | null {
  const photo = mediaId ? photos.get(mediaId) : undefined;
  if (!photo) return null;
  const { url, width, height } = photo;
  return { url, width, height };
}

/** The blocks for a visitor: ids of photos become the photos. */
export function blocksForVisitor(
  blocks: readonly ContentBlock[],
  photos: ReadonlyMap<string, ContentPhoto>,
): StorefrontBlock[] {
  const shown = <T extends { mediaId: string | null }>({
    mediaId,
    ...rest
  }: T) => ({ ...rest, photo: photoFor(photos, mediaId) });
  return blocks.map((block): StorefrontBlock => {
    // Two cases, not one: a union would lose which photo belongs to which block.
    switch (block.type) {
      case 'photo':
        return shown(block);
      case 'banner':
        return shown(block);
      case 'cards':
        return { ...block, items: block.items.map(shown) };
      default:
        return block;
    }
  });
}
