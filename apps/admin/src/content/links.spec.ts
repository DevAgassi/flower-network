import { describe, expect, it } from 'vitest';
import { linksOf, sameLinks } from './links';

const links = {
  rubricId: 'r',
  tagIds: ['a', 'b'],
  taxonIds: ['c'],
  productIds: ['p', 'q'],
};

describe('links of an article', () => {
  it('come from the answer of the API; a page has none', () => {
    expect(
      linksOf({
        rubricId: 'r',
        links: {
          tagIds: ['a', 'b'],
          taxonIds: ['c'],
          products: [
            { id: 'p', name: 'Peony' },
            { id: 'q', name: 'Rose' },
          ],
        },
      }),
    ).toEqual(links);
    expect(linksOf({ rubricId: null, links: null })).toBeNull();
  });

  it('change with the order of products only', () => {
    expect(sameLinks(links, { ...links, tagIds: ['b', 'a'] })).toBe(true);
    expect(sameLinks(links, { ...links, productIds: ['q', 'p'] })).toBe(false);
    expect(sameLinks(links, { ...links, tagIds: ['a'] })).toBe(false);
    expect(sameLinks(links, { ...links, rubricId: 'x' })).toBe(false);
    expect(sameLinks(null, null)).toBe(true);
    expect(sameLinks(links, null)).toBe(false);
  });
});
