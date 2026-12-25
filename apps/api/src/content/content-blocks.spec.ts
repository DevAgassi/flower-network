import { randomUUID } from 'node:crypto';
import {
  blocksForVisitor,
  CONTENT_LIMITS,
  type ContentBlock,
  contentBlockSchema,
  mediaIdsOf,
  type PageContent,
  pageContentSchema,
  pageProblems,
  taxonIdsOf,
} from './content-blocks.js';
import { pageSlugSchema, saveDraftRequestSchema } from './content.contract.js';

const id = () => randomUUID();
const photoId = id();
const taxonId = id();

/** One finished block of every type. */
const blocks: ContentBlock[] = [
  { type: 'text', id: id(), title: null, body: 'Hello' },
  { type: 'photo', id: id(), mediaId: photoId, alt: null, caption: null },
  {
    type: 'banner',
    id: id(),
    title: 'Banner',
    text: null,
    link: { label: 'Open', href: '/products' },
    tone: 'sky',
    mediaId: null,
    place: 'right',
  },
  {
    type: 'cards',
    id: id(),
    title: 'Cards',
    items: [
      { label: 'A', text: null, href: '/stores', tone: 'love', mediaId: null },
      { label: 'B', text: null, href: '/', tone: 'sky', mediaId: photoId },
    ],
  },
  {
    type: 'questions',
    id: id(),
    title: 'Questions',
    items: [{ ask: 'Why?', answer: 'Because' }],
  },
  {
    type: 'facts',
    id: id(),
    tables: [
      { title: 'Prices', rows: [{ name: 'Kyiv', note: null, value: '100' }] },
    ],
  },
  {
    type: 'steps',
    id: id(),
    title: 'Care',
    tone: 'sky',
    items: [{ drawing: 'water', title: 'Water', text: 'Every day' }],
  },
  { type: 'products', id: id(), title: 'Roses', taxonId },
  { type: 'stores', id: id(), title: 'Our stores' },
  { type: 'delivery', id: id(), title: 'Prices' },
];

const page = (over: Partial<PageContent> = {}): PageContent => ({
  title: 'Delivery',
  seoTitle: null,
  seoDescription: null,
  blocks,
  ...over,
});
const taxons = new Set([taxonId]);

describe('content blocks', () => {
  it('accept a finished block of every type', () => {
    expect(pageContentSchema.parse(page())).toEqual(page());
    expect(pageProblems(page(), taxons)).toEqual([]);
  });

  it('accept an unfinished block: a draft may be saved at any moment', () => {
    const block = { type: 'text', id: id(), title: '', body: '' };
    expect(contentBlockSchema.safeParse(block).success).toBe(true);
  });

  it.each([
    ['/products?sort=price_asc', true],
    ['https://example.com/a', true],
    ['mailto:hello@example.com', true],
    ['tel:+380501112233', true],
    ['', true],
    ['javascript:alert(1)', false],
    ['//example.com', false],
    ['/\\example.com', false],
    ['data:text/html,x', false],
    ['products', false],
  ])('take %s as a link: %s', (href, accepted) => {
    const link = { label: 'Open', href };
    const block = { ...blocks[2], link };
    expect(contentBlockSchema.safeParse(block).success).toBe(accepted);
  });

  it.each([
    ['a NUL', 'a\u0000b', false],
    ['half of an emoji', 'a\ud83d', false],
    ['an emoji, a tab and lines', 'a 🌷\tb\r\nc', true],
  ])('take %s in a text: jsonb decides', (_name, body, accepted) => {
    const block = { type: 'text', id: id(), title: null, body };
    expect(contentBlockSchema.safeParse(block).success).toBe(accepted);
  });

  it('store ids in lower case, as the photos are', () => {
    const block = { ...blocks[1], mediaId: photoId.toUpperCase() };
    expect(contentBlockSchema.parse(block)).toMatchObject({ mediaId: photoId });
  });

  it('name their photos and categories', () => {
    expect(mediaIdsOf(page())).toEqual([photoId, photoId]);
    expect(taxonIdsOf(page())).toEqual([taxonId]);
  });

  it('give a visitor the photo and never its id', () => {
    const photo = {
      id: photoId,
      url: 'https://s3/x.webp',
      width: 2,
      height: 1,
    };
    const shown = blocksForVisitor(blocks, new Map([[photoId, photo]]));
    const view = { url: photo.url, width: 2, height: 1 };
    expect(shown[1]).toMatchObject({ type: 'photo', photo: view });
    expect(shown[2]).toMatchObject({ type: 'banner', photo: null });
    expect(shown[3]).toMatchObject({
      items: [{ photo: null }, { photo: view }],
    });
    expect(JSON.stringify(shown)).not.toContain(photoId);
  });
});

describe('pageProblems', () => {
  const paths = (content: PageContent) =>
    pageProblems(content, taxons).map(({ path }) => path);

  it('wants a title and at least one block', () => {
    expect(paths(page({ title: '', blocks: [] }))).toEqual(['title', 'blocks']);
  });

  it('wants a summary and a cover of an article only', () => {
    const paths = (content: PageContent) =>
      pageProblems(content, taxons, 'article').map(({ path }) => path);
    // An article written before the fields existed has neither.
    expect(paths(page())).toEqual(['summary', 'coverId']);
    expect(paths(page({ summary: '', coverId: null }))).toEqual([
      'summary',
      'coverId',
    ]);
    const finished = page({ summary: 'Short', coverId: photoId });
    expect(paths(finished)).toEqual([]);
    expect(mediaIdsOf(finished)).toContain(photoId);
    expect(mediaIdsOf(page({ blocks: [], coverId: photoId }))).toEqual([
      photoId,
    ]);
  });

  it('wants a summary of news, and no cover', () => {
    const paths = (content: PageContent) =>
      pageProblems(content, taxons, 'news').map(({ path }) => path);
    expect(paths(page())).toEqual(['summary']);
    expect(paths(page({ summary: 'Short' }))).toEqual([]);
  });

  it('names every empty field a visitor would miss, with its block', () => {
    const unfinished: ContentBlock[] = [
      { type: 'text', id: id(), title: null, body: '' },
      { type: 'photo', id: id(), mediaId: null, alt: null, caption: null },
      {
        type: 'banner',
        id: id(),
        title: '',
        text: null,
        link: { label: '', href: '' },
        tone: 'sky',
        mediaId: null,
        place: 'light',
      },
      { type: 'cards', id: id(), title: 'Cards', items: [] },
      {
        type: 'questions',
        id: id(),
        title: 'Questions',
        items: [
          { ask: 'Why?', answer: 'Because' },
          { ask: 'How?', answer: '' },
        ],
      },
      {
        type: 'facts',
        id: id(),
        tables: [{ title: '', rows: [{ name: 'A', note: null, value: '' }] }],
      },
      { type: 'facts', id: id(), tables: [] },
      { type: 'steps', id: id(), title: 'Care', tone: 'sky', items: [] },
      { type: 'products', id: id(), title: 'Roses', taxonId: null },
      { type: 'stores', id: id(), title: '' },
      { type: 'delivery', id: id(), title: '' },
    ];
    expect(paths(page({ blocks: unfinished }))).toEqual([
      'blocks.0.body',
      'blocks.1.mediaId',
      'blocks.2.title',
      'blocks.2.link.label',
      'blocks.2.link.href',
      'blocks.3.items',
      'blocks.4.items.1.answer',
      'blocks.5.tables.0.title',
      'blocks.5.tables.0.rows.0.value',
      'blocks.6.tables',
      'blocks.7.items',
      'blocks.8.taxonId',
      'blocks.9.title',
      'blocks.10.title',
    ]);
    expect(pageProblems(page({ blocks: unfinished }), taxons)[0].blockId).toBe(
      unfinished[0].id,
    );
  });

  it('names every example of a template nobody has checked', () => {
    const answer = 'Within [[24 hours]]';
    const block: ContentBlock = {
      type: 'questions',
      id: id(),
      title: 'Questions',
      items: [
        { ask: 'Why [1]?', answer: '[a link](/stores)' },
        { ask: 'When?', answer },
      ],
    };
    const content = page({ seoDescription: '[[Text]]', blocks: [block] });
    expect(pageProblems(content, taxons)).toEqual([
      { path: 'seoDescription', blockId: null, problem: 'placeholder' },
      {
        path: 'blocks.0.items.1.answer',
        blockId: block.id,
        problem: 'placeholder',
      },
    ]);
  });

  it('refuses a category that is gone', () => {
    expect(pageProblems(page(), new Set())).toEqual([
      {
        path: 'blocks.7.taxonId',
        blockId: blocks[7].id,
        problem: 'unknown_category',
      },
    ]);
  });
});

describe('requests', () => {
  it.each([
    ['delivery', true],
    ['payment-and-delivery', true],
    ['cart', false],
    ['blog', false],
    ['Delivery', false],
    ['a--b', false],
    ['delivery/kyiv', false],
  ])('take %s as an address: %s', (slug, accepted) => {
    expect(pageSlugSchema.safeParse(slug).success).toBe(accepted);
  });

  it('refuse two blocks with one id', () => {
    const content = page({ blocks: [blocks[0], blocks[0]] });
    expect(
      saveDraftRequestSchema.safeParse({ version: 1, content }).success,
    ).toBe(false);
  });

  it('refuse a version the request limit of the API would cut', () => {
    const body = 'ї'.repeat(CONTENT_LIMITS.markdown);
    const text = () => ({ type: 'text' as const, id: id(), title: null, body });
    const save = (count: number) =>
      saveDraftRequestSchema.safeParse({
        version: 1,
        content: page({ blocks: Array.from({ length: count }, text) }),
      }).success;
    expect(save(1)).toBe(true);
    expect(save(2)).toBe(false);
  });
});
