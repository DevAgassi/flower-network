import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ARTICLE_CURSOR, parseBlogSearch } from './blog-search';

const cursor = '1798192800123_0198c1f0-0000-7000-8000-000000000001';

describe('the page of the blog in the address', () => {
  it('is the cursor of the API', () => {
    const { paths } = JSON.parse(
      readFileSync(
        resolve(import.meta.dirname, '../../../api/openapi.json'),
        'utf8',
      ),
    );
    const parameter = paths['/storefront/articles'].get.parameters.find(
      ({ name }: { name: string }) => name === 'cursor',
    );
    expect(parameter.schema.pattern).toBe(ARTICLE_CURSOR.source);
    expect(parseBlogSearch({ cursor, other: '1' })).toEqual({ cursor });
  });

  it('is the first one for anything else', () => {
    for (const broken of [undefined, '', 'abc', 5, [cursor], `${cursor}0`]) {
      expect(parseBlogSearch({ cursor: broken })).toEqual({});
    }
  });
});
