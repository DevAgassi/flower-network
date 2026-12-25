import {
  ARTICLE_CURSOR,
  articleCursor,
  parseArticleCursor,
} from './article-cursor.js';

const id = '0198c1f0-0000-7000-8000-000000000001';

describe('article cursor', () => {
  it('comes back as it was, to the millisecond', () => {
    const publishedAt = new Date('2026-12-25T10:00:00.123Z');
    const cursor = articleCursor(publishedAt, id);
    expect(cursor).toMatch(ARTICLE_CURSOR);
    expect(parseArticleCursor(cursor)).toEqual({ publishedAt, id });
  });

  it('refuses what is not a cursor', () => {
    for (const cursor of ['', id, `_${id}`, `1_${id}x`, `-1_${id}`, '1_2']) {
      expect(cursor).not.toMatch(ARTICLE_CURSOR);
    }
  });

  it('accepts no moment that a date cannot hold', () => {
    const last = `${'9'.repeat(14)}_${id}`;
    expect(last).toMatch(ARTICLE_CURSOR);
    expect(() =>
      parseArticleCursor(last).publishedAt.toISOString(),
    ).not.toThrow();
  });
});
