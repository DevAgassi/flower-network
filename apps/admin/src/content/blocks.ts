import type { ApiSchemas } from '@flower/api-client';

// What the page editor does with the content of a page (CNT-02). Pure: the
// components hold the state. The limits mirror
// apps/api/src/content/content-blocks.ts.

/** What staff write: a page has its own address, an article is in the blog. */
export const CONTENT_KINDS = ['page', 'article', 'news'] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

export type PageContent = ApiSchemas['PageContent'];
export type Block = PageContent['blocks'][number];
export type BlockType = Block['type'];
export type BlockOf<T extends BlockType> = Extract<Block, { type: T }>;

export const LIMITS = {
  blocks: 40,
  items: 30,
  tables: 2,
  title: 200,
  seoDescription: 300,
  summary: 300,
  line: 300,
  paragraph: 2_000,
  markdown: 30_000,
  href: 500,
  slug: 100,
  footerPosition: 99,
  topicName: 100,
  holidayName: 100,
  holidayDescription: 300,
  /** Tags, categories or products of one article. */
  links: 12,
  bytes: 90_000,
} as const;

/** Texts a new page can start from; each name is also the address it suggests. */
export const PAGE_TEMPLATES = ['delivery', 'returns', 'contacts'] as const;
export type PageTemplate = (typeof PAGE_TEMPLATES)[number];

/** In the order the editor offers them. */
export const BLOCK_TYPES = [
  'text',
  'photo',
  'banner',
  'cards',
  'questions',
  'facts',
  'steps',
  'products',
  'stores',
  'delivery',
] as const satisfies readonly BlockType[];

export const TONES = ['sky', 'love', 'birthday'] as const;
export const PLACES = ['light', 'dark', 'right'] as const;
export const DRAWINGS = ['fresh', 'water', 'bloom', 'trim', 'dry'] as const;

export const emptyContent = (title = ''): PageContent => ({
  title,
  seoTitle: null,
  seoDescription: null,
  summary: null,
  coverId: null,
  blocks: [],
});

export const newCard = (): BlockOf<'cards'>['items'][number] => ({
  label: '',
  text: null,
  href: '',
  tone: 'sky',
  mediaId: null,
});
export const newQuestion = () => ({ ask: '', answer: '' });
export const newRow = () => ({ name: '', note: null, value: '' });
export const newTable = () => ({ title: '', rows: [newRow()] });
export const newStep = (): BlockOf<'steps'>['items'][number] => ({
  drawing: 'fresh',
  title: '',
  text: '',
});

/** An empty block; a list starts with one item, because it cannot be published without any. */
export function newBlock(type: BlockType, id: string): Block {
  switch (type) {
    case 'text':
      return { type, id, title: null, body: '' };
    case 'photo':
      return { type, id, mediaId: null, alt: null, caption: null };
    case 'banner':
      return {
        type,
        id,
        title: '',
        text: null,
        link: null,
        tone: 'sky',
        mediaId: null,
        place: 'right',
      };
    case 'cards':
      return { type, id, title: '', items: [newCard()] };
    case 'questions':
      return { type, id, title: '', items: [newQuestion()] };
    case 'facts':
      return { type, id, tables: [newTable()] };
    case 'steps':
      return { type, id, title: '', tone: 'sky', items: [newStep()] };
    case 'products':
      return { type, id, title: '', taxonId: null };
    case 'stores':
    case 'delivery':
      return { type, id, title: '' };
  }
}

/** `list` with the item at `index` moved by `delta`; the same list when it would leave it. */
export function moved<T>(list: readonly T[], index: number, delta: -1 | 1) {
  const target = index + delta;
  const next = [...list];
  if (!(index in next) || !(target in next)) return next;
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

/** A copy of a version for another language: its blocks are blocks of their own. */
export function copyContent(
  content: PageContent,
  newId: () => string,
): PageContent {
  return {
    ...content,
    blocks: content.blocks.map((block) => ({ ...block, id: newId() })),
  };
}

/** The addresses the API takes; an empty one is allowed in a draft. */
const HREF =
  /^(?:|\/(?!\/)[^\s\\]*|https?:\/\/[^\s\\/][^\s\\]*|mailto:[^\s\\]+|tel:\+?[0-9]+)$/;

export const isHref = (address: string) => HREF.test(address.trim());

/** Every link address of a block. */
function hrefsOf(block: Block): string[] {
  if (block.type === 'cards') return block.items.map((item) => item.href);
  if (block.type === 'banner' && block.link) return [block.link.href];
  return [];
}

export type SaveProblem = 'badLink' | 'tooLong';

/** Why the API would refuse to save a version, as far as the fields do not prevent it themselves. */
export function saveProblem(content: PageContent): SaveProblem | null {
  if (!content.blocks.every((block) => hrefsOf(block).every(isHref))) {
    return 'badLink';
  }
  const bytes = new TextEncoder().encode(JSON.stringify(content)).length;
  return bytes > LIMITS.bytes ? 'tooLong' : null;
}

/** Fields a problem can name, by the last word of its path. */
export const PROBLEM_FIELDS = [
  'title',
  'summary',
  'coverId',
  'blocks',
  'body',
  'mediaId',
  'label',
  'href',
  'items',
  'ask',
  'answer',
  'tables',
  'rows',
  'name',
  'value',
  'text',
  'taxonId',
  'seoTitle',
  'seoDescription',
  'alt',
  'caption',
  'note',
] as const;
export type ProblemField = (typeof PROBLEM_FIELDS)[number];

export interface ProblemPlace {
  /** Number of the block on the page, from 1; null for a field of the page. */
  block: number | null;
  /** Number of the card, question, step or row, from 1; null outside a list. */
  item: number | null;
  /** Null for a field this editor does not know. */
  field: ProblemField | null;
}

/** `blocks.2.items.0.answer` → block 3, item 1, the answer. */
export function problemPlace(path: string): ProblemPlace {
  const parts = path.split('.');
  const number = (part: string | undefined) =>
    part !== undefined && /^\d+$/.test(part) ? Number(part) + 1 : null;
  const inBlock = parts[0] === 'blocks' && parts.length > 1;
  const rest = inBlock ? parts.slice(2) : parts;
  const last = rest.at(-1);
  return {
    block: inBlock ? number(parts[1]) : null,
    item: number(rest.filter((part) => /^\d+$/.test(part)).at(-1)),
    field: PROBLEM_FIELDS.find((field) => field === last) ?? null,
  };
}
