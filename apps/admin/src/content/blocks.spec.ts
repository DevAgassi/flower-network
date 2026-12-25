import { describe, expect, it } from 'vitest';
import {
  BLOCK_TYPES,
  copyContent,
  emptyContent,
  isHref,
  moved,
  newBlock,
  newCard,
  problemPlace,
  saveProblem,
} from './blocks';

describe('blocks of the page editor', () => {
  it('makes an empty block of every type', () => {
    expect(BLOCK_TYPES.map((type) => newBlock(type, 'x').type)).toEqual([
      ...BLOCK_TYPES,
    ]);
  });

  it('moves an item, but never out of the list', () => {
    expect(moved(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moved(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
    expect(moved(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c']);
  });

  it('gives the blocks of a copy ids of their own', () => {
    let next = 0;
    const source = {
      ...emptyContent('Delivery'),
      blocks: [newBlock('text', 'a'), newBlock('photo', 'b')],
    };
    const copy = copyContent(source, () => `new-${++next}`);
    expect(copy.title).toBe('Delivery');
    expect(copy.blocks.map(({ id }) => id)).toEqual(['new-1', 'new-2']);
    expect(source.blocks.map(({ id }) => id)).toEqual(['a', 'b']);
  });

  it.each([
    ['', true],
    ['/products?sort=price_asc', true],
    ['https://example.com', true],
    ['tel:+380441234567', true],
    ['products', false],
    ['//evil.example', false],
    ['javascript:alert(1)', false],
    ['/two words', false],
  ])('address %j: %s', (address, ok) => {
    expect(isHref(address)).toBe(ok);
  });

  it('finds what the API would refuse', () => {
    const cards = (href: string) => ({
      type: 'cards' as const,
      id: 'c',
      title: '',
      items: [{ ...newCard(), href }],
    });
    const page = (...blocks: ReturnType<typeof newBlock>[]) => ({
      ...emptyContent(),
      blocks,
    });
    expect(saveProblem(page(cards('/stores')))).toBeNull();
    expect(saveProblem(page(cards('stores')))).toBe('badLink');
    const long = {
      type: 'text' as const,
      id: 't',
      title: null,
      body: 'ї'.repeat(28_000),
    };
    expect(saveProblem(page(long))).toBeNull();
    expect(saveProblem(page(long, long))).toBe('tooLong');
  });
});

describe('problemPlace', () => {
  it.each([
    ['title', { block: null, item: null, field: 'title' }],
    ['blocks', { block: null, item: null, field: 'blocks' }],
    ['blocks.0.body', { block: 1, item: null, field: 'body' }],
    ['blocks.2.items', { block: 3, item: null, field: 'items' }],
    ['blocks.2.items.0.answer', { block: 3, item: 1, field: 'answer' }],
    ['blocks.1.tables.0.rows.4.value', { block: 2, item: 5, field: 'value' }],
    ['blocks.1.link.href', { block: 2, item: null, field: 'href' }],
    ['blocks.1.newField', { block: 2, item: null, field: null }],
  ])('%s', (path, place) => {
    expect(problemPlace(path)).toEqual(place);
  });
});
