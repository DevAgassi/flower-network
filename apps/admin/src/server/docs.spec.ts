import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDocsFolder } from '#/docs/folder';
import { createLibrary } from '#/docs/library';
import { getLibrary } from './docs';

describe('getLibrary', () => {
  it('bundles every document of docs/ except the templates', () => {
    const expected = createLibrary(
      readDocsFolder(join(import.meta.dirname, '../../../../docs')),
    );
    const paths = getLibrary().docs.map((doc) => doc.path);
    expect(paths).toEqual(expected.docs.map((doc) => doc.path));
    expect(paths.some((path) => path.startsWith('_templates'))).toBe(false);
  });
});
