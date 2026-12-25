import type { ApiSchemas } from '@flower/api-client';
import { describe, expect, it } from 'vitest';
import type { ProductCard } from '#/catalog/catalog.functions';
import { firstPhoto, sectionsOf, shownTaxons } from './page-sections.server';

type Block = ApiSchemas['StorefrontContentBlock'];

const site = { locale: 'uk', locales: ['en', 'uk'] };
const file = { url: 'https://cdn.example/a.webp', width: 8, height: 4 };
const products = (id: string, taxonId: string | null): Block => ({
  type: 'products',
  id,
  title: 'Roses',
  taxonId,
});
const banner = (more: Partial<Extract<Block, { type: 'banner' }>>): Block => ({
  type: 'banner',
  id: 'b',
  title: 'Sale',
  text: '',
  link: null,
  tone: 'love',
  photo: null,
  place: 'dark',
  ...more,
});
const cards: Block = {
  type: 'cards',
  id: 'c',
  title: 'Ways',
  items: [
    { label: 'Pickup', text: null, href: '/stores', tone: 'sky', photo: file },
    { label: 'Bad', text: null, href: 'nowhere', tone: 'sky', photo: null },
  ],
};

describe('sectionsOf', () => {
  it('turns links and photos into props of the sections', () => {
    const [first, second] = sectionsOf(
      [
        banner({ link: { label: 'Buy', href: '/products' }, photo: file }),
        cards,
      ],
      site,
      new Map(),
    );
    expect(first).toEqual({
      type: 'banner',
      id: 'b',
      title: 'Sale',
      text: undefined,
      link: { path: '/uk/products', label: 'Buy' },
      tone: 'love',
      photo: { ...file, alt: null, place: 'dark' },
    });
    expect(second).toMatchObject({
      cards: [{ label: 'Pickup', path: '/uk/stores', photo: file }],
    });
  });

  it('leaves out what has nothing to show', () => {
    const row = [{ id: 'p' }] as ProductCard[];
    const blocks: Block[] = [
      { type: 'photo', id: '1', photo: null, alt: null, caption: null },
      products('2', 'gone'),
      products('3', null),
      products('4', 'roses'),
      { type: 'video', id: '5' } as unknown as Block,
    ];
    const shown = sectionsOf(
      blocks,
      site,
      new Map([
        ['roses', row],
        ['gone', []],
      ]),
    );
    expect(shown.map(({ id }) => id)).toEqual(['4']);
  });
});

it('shows delivery prices only when there are any', () => {
  const blocks: Block[] = [{ type: 'delivery', id: 'd', title: 'Prices' }];
  const stores = [{ id: 's', name: 'Shop', zones: [] }];
  expect(sectionsOf(blocks, site, new Map())).toEqual([]);
  expect(sectionsOf(blocks, site, new Map(), stores)).toEqual([
    { type: 'delivery', id: 'd', title: 'Prices', stores },
  ]);
});

it('names every category once', () => {
  expect(
    shownTaxons([
      products('1', 'roses'),
      products('2', 'roses'),
      products('3', null),
    ]),
  ).toEqual(['roses']);
});

it('takes the first photo of the page for social networks', () => {
  expect(firstPhoto([banner({}), banner({ photo: file })])).toBe(file.url);
  expect(firstPhoto([banner({})])).toBeNull();
});
