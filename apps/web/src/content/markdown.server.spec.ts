import { describe, expect, it } from 'vitest';
import type { RichBlock } from '#/sections/rich-text';
import { contentLink } from './content-links';
import { parseMarkdown } from './markdown.server';

const parse = (source: string, top: 2 | 3 = 2) =>
  parseMarkdown(source, {
    top,
    link: (address) =>
      contentLink(address, { locale: 'en', locales: ['en', 'uk'] }),
  });
const paragraph = (...children: unknown[]) => ({ type: 'paragraph', children });

describe('parseMarkdown', () => {
  it('reads the formatting a page needs', () => {
    expect(
      parse('Hello **all** and *you*\\\nnext\n\n> said\n\n---\n\n3. a\n4. b'),
    ).toEqual([
      paragraph(
        'Hello ',
        { type: 'strong', children: ['all'] },
        ' and ',
        { type: 'em', children: ['you'] },
        { type: 'break' },
        'next',
      ),
      { type: 'quote', children: [paragraph('said')] },
      { type: 'rule' },
      { type: 'list', start: 3, items: [[paragraph('a')], [paragraph('b')]] },
    ]);
    expect(parse('- a\n  - b')).toEqual([
      {
        type: 'list',
        start: null,
        items: [
          [
            paragraph('a'),
            { type: 'list', start: null, items: [[paragraph('b')]] },
          ],
        ],
      },
    ]);
  });

  it('puts the headings under the one above the text', () => {
    const levels = (source: string, top: 2 | 3) =>
      parse(source, top).flatMap((block) =>
        block.type === 'heading' ? [block.level] : [],
      );
    expect(levels('# a\n## b\n# c', 2)).toEqual([2, 3, 2]);
    expect(levels('### a\n#### b', 3)).toEqual([3, 4]);
    expect(levels('# a\n###### b', 3)).toEqual([3, 4]);
  });

  it('shows HTML and code as they were typed', () => {
    const text = (source: string) =>
      parse(source).map((block) =>
        block.type === 'paragraph' ? block.children.join('') : block,
      );
    expect(text('<script>alert(1)</script>')).toEqual([
      '<script>alert(1)</script>',
    ]);
    expect(text('a <img src=x onerror=alert(1)> b')).toEqual([
      'a <img src=x onerror=alert(1)> b',
    ]);
    expect(text('    indented')).toEqual(['indented']);
    expect(text('`code`')).toEqual(['`code`']);
  });

  it('keeps only links that may be opened', () => {
    expect(parse('[shop](/uk/products?from=100#top)')).toEqual([
      paragraph({
        type: 'link',
        link: { path: '/en/products', search: { from: 100 }, hash: 'top' },
        children: ['shop'],
      }),
    ]);
    expect(parse('<https://example.com/a>')).toEqual([
      paragraph({
        type: 'link',
        link: { path: 'https://example.com/a' },
        children: ['https://example.com/a'],
      }),
    ]);
    for (const address of [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'java&#115;cript:alert(1)',
      '&#1;javascript:alert(1)',
      'data:text/html,x',
      '//evil.example',
      '/\\evil.example',
      'products',
    ]) {
      expect(parse(`[a **b**](<${address}>)`)).toEqual([
        paragraph('a ', { type: 'strong', children: ['b'] }),
      ]);
    }
  });

  it('keeps the words of a photo: photos have blocks of their own', () => {
    expect(parse('![Red rose](/a.webp) here')).toEqual([
      paragraph('Red rose', ' here'),
    ]);
  });

  it('does not run out of stack on a text of brackets', () => {
    const depth = (blocks: RichBlock[]): number => {
      const [first] = blocks;
      return first?.type === 'quote' ? 1 + depth(first.children) : 0;
    };
    expect(depth(parse(`${'>'.repeat(5_000)} a`))).toBeLessThan(20);
    expect(() =>
      parse(`${'*'.repeat(5_000)}a${'*'.repeat(5_000)}`),
    ).not.toThrow();
  });
});

describe('contentLink', () => {
  const site = { locale: 'uk', locales: ['en', 'uk'] };

  it.each([
    ['/', { path: '/uk' }],
    ['/delivery', { path: '/uk/delivery' }],
    ['/en/delivery', { path: '/uk/delivery' }],
    ['/english', { path: '/uk/english' }],
    [
      '/products?sort=price_asc',
      { path: '/uk/products', search: { sort: 'price_asc' } },
    ],
    ['tel:+380441234567', { path: 'tel:+380441234567' }],
    ['mailto:a@example.com', { path: 'mailto:a@example.com' }],
  ])('%s', (address, link) => {
    expect(contentLink(address, site)).toEqual(link);
  });

  it('refuses an address it does not know', () => {
    expect(contentLink('', site)).toBeNull();
    expect(contentLink('ftp://example.com', site)).toBeNull();
  });
});
