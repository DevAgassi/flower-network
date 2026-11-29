import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDocsFolder } from './folder';
import {
  type Doc,
  DocsError,
  canRead,
  createLibrary,
  docPathOf,
  groupDocs,
  parseDoc,
  plainText,
  readableDocs,
  searchDocs,
} from './library';

function md(frontmatter: string, body = '# Title\n\nText.'): string {
  return `---\n${frontmatter}\n---\n\n${body}\n`;
}

const VALID =
  'title: Count the stock\nmodule: inventory\nkind: guide\naudience: [florist, admin, owner]';

function doc(overrides: Partial<Doc> & Pick<Doc, 'path'>): Doc {
  return {
    title: overrides.path,
    module: 'inventory',
    kind: 'reference',
    audience: ['developer'],
    body: '',
    text: '',
    ...overrides,
  };
}

describe('docPathOf', () => {
  it('takes the path after docs/ without .md, from any prefix', () => {
    expect(
      docPathOf('../../../../docs/modules/inventory/guides/stock.md'),
    ).toBe('modules/inventory/guides/stock');
    expect(docPathOf('docs/README.md')).toBe('README');
    expect(docPathOf('docs\\apps\\admin.md')).toBe('apps/admin');
  });

  it('skips templates, other files and files outside docs/', () => {
    expect(docPathOf('docs/_templates/guide.md')).toBeNull();
    expect(docPathOf('docs/modules/inventory/diagram.png')).toBeNull();
    expect(docPathOf('README.md')).toBeNull();
  });
});

describe('parseDoc', () => {
  it('reads the frontmatter and keeps the body without it', () => {
    const result = parseDoc('modules/inventory/guides/counts', md(VALID));
    expect(result.problems).toEqual([]);
    expect(result.doc).toMatchObject({
      path: 'modules/inventory/guides/counts',
      title: 'Count the stock',
      module: 'inventory',
      kind: 'guide',
      audience: ['florist', 'admin', 'owner'],
      body: '# Title\n\nText.\n',
      text: 'Text.',
    });
  });

  it('drops trailing comments and quotes, keeps colons and # inside the title', () => {
    const result = parseDoc(
      'x',
      md(
        'title: "Outbox: how C# clients see it"\nmodule: platform # folder\nkind: reference # see the table\naudience: [developer] # roles',
      ),
    );
    expect(result.doc).toMatchObject({
      title: 'Outbox: how C# clients see it',
      module: 'platform',
      kind: 'reference',
      audience: ['developer'],
    });
  });

  it('reports a missing frontmatter', () => {
    expect(parseDoc('x', '# Title\n').problems).toEqual(['x: no frontmatter']);
  });

  it('reports every missing field', () => {
    expect(parseDoc('x', md('title: T')).problems).toEqual([
      'x: frontmatter has no "module"',
      'x: frontmatter has no "kind"',
      'x: frontmatter has no "audience"',
    ]);
  });

  it('rejects an unknown kind, an unknown audience and an audience that is not a list', () => {
    expect(
      parseDoc(
        'x',
        md('title: T\nmodule: m\nkind: howto\naudience: [florist, cashier]'),
      ).problems,
    ).toEqual(['x: unknown kind "howto"', 'x: unknown audience "cashier"']);
    expect(
      parseDoc('x', md('title: T\nmodule: m\nkind: guide\naudience: florist'))
        .problems,
    ).toEqual(['x: audience must be a list, e.g. [developer]']);
  });

  it('rejects a module that is not a folder name', () => {
    expect(
      parseDoc(
        'x',
        md('title: T\nmodule: Stock Things\nkind: guide\naudience: [owner]'),
      ).problems,
    ).toEqual(['x: module "Stock Things" is not a folder name']);
  });
});

describe('createLibrary', () => {
  it('lists every invalid document at once', () => {
    const build = () =>
      createLibrary({
        'docs/a.md': md('title: A\nmodule: m\nkind: nope\naudience: [owner]'),
        'docs/b.md': '# no frontmatter',
        'docs/c.md': md(VALID),
      });
    expect(build).toThrow(DocsError);
    expect(build).toThrow(/a: unknown kind "nope"[\s\S]*b: no frontmatter/);
  });

  it('skips templates and sorts by path', () => {
    const library = createLibrary({
      'docs/z.md': md(VALID),
      'docs/_templates/guide.md': 'not valid',
      'docs/a.md': md(VALID),
    });
    expect(library.docs.map((item) => item.path)).toEqual(['a', 'z']);
    expect(library.byPath.get('z')?.title).toBe('Count the stock');
  });
});

describe('canRead', () => {
  it('lets the owner read everything', () => {
    expect(canRead('owner', { audience: ['developer'] })).toBe(true);
    expect(canRead('owner', { audience: ['customer'] })).toBe(true);
  });

  it('lets other roles read only documents that list them', () => {
    expect(canRead('admin', { audience: ['developer'] })).toBe(false);
    expect(canRead('admin', { audience: ['owner', 'admin'] })).toBe(true);
    expect(canRead('florist', { audience: ['owner', 'admin'] })).toBe(false);
    expect(canRead('florist', { audience: ['florist', 'admin'] })).toBe(true);
    expect(canRead('courier', { audience: ['florist'] })).toBe(false);
  });
});

describe('the docs/ folder of the repository', () => {
  const library = createLibrary(
    readDocsFolder(join(import.meta.dirname, '../../../../docs')),
  );
  const pathsOf = (role: Parameters<typeof readableDocs>[1]) =>
    readableDocs(library.docs, role).map((item) => item.path);

  it('parses: every document has a valid frontmatter', () => {
    expect(library.docs.length).toBeGreaterThan(50);
    expect(library.byPath.has('README')).toBe(true);
  });

  it('gives the owner every document', () => {
    expect(pathsOf('owner')).toEqual(library.docs.map((item) => item.path));
  });

  it('gives the admin no developer-only document', () => {
    const paths = pathsOf('admin');
    expect(paths).toContain('modules/procurement/guides/goods-receipts');
    expect(paths).not.toContain('apps/admin');
    expect(paths).not.toContain('modules/platform/guides/owner-settings');
    for (const path of paths) {
      expect(library.byPath.get(path)?.audience).toContain('admin');
    }
  });

  it('gives a florist only florist documents and a courier only courier documents', () => {
    expect(pathsOf('florist')).toContain('modules/inventory/guides/transfers');
    expect(pathsOf('florist')).not.toContain(
      'modules/procurement/guides/goods-receipts',
    );
    for (const path of pathsOf('florist')) {
      expect(library.byPath.get(path)?.audience).toContain('florist');
    }
    expect(pathsOf('courier')).toEqual(
      expect.arrayContaining([
        'modules/admin-ui/guides/sign-in',
        'modules/admin-ui/guides/docs',
      ]),
    );
    for (const path of pathsOf('courier')) {
      expect(library.byPath.get(path)?.audience).toContain('courier');
    }
  });
});

describe('plainText', () => {
  it('drops the page title, link targets, fences, table rules and emphasis', () => {
    expect(
      plainText(
        '# Page\n\nSee [the ledger](ledger.md) and **bold** `code`.\n\n```ts\nconst a = 1;\n```\n\n| A | B |\n| - | --- |\n| 1 | 2 |\n\n## Next\n> quoted',
      ),
    ).toBe('See the ledger and bold code . const a = 1; A B 1 2 Next quoted');
  });
});

describe('searchDocs', () => {
  const docs = [
    doc({
      path: 'a',
      title: 'Write off goods',
      kind: 'guide',
      text: 'Take wilted roses off the stock.',
    }),
    doc({
      path: 'b',
      title: 'Write-offs',
      text: 'How a write off moves stock.',
    }),
    doc({
      path: 'c',
      title: 'Stock ledger',
      text: 'Every movement of roses is a row.',
    }),
    doc({ path: 'd', title: 'Prices', text: 'Nothing about it.' }),
  ];

  it('needs every word in the title or the text, case-insensitive', () => {
    expect(searchDocs(docs, 'ROSES stock').map((hit) => hit.path)).toEqual([
      'c',
      'a',
    ]);
    expect(searchDocs(docs, 'roses prices')).toEqual([]);
  });

  it('puts title matches first', () => {
    expect(searchDocs(docs, 'write off').map((hit) => hit.path)).toEqual([
      'a',
      'b',
    ]);
  });

  it('returns a snippet around the first match, without the text or audience', () => {
    const [hit] = searchDocs(
      [
        doc({
          path: 'x',
          title: 'Long',
          text: `${'word '.repeat(40)}needle ${'tail '.repeat(60)}`,
        }),
      ],
      'needle',
    );
    expect(hit.snippet).toMatch(/^… .*needle.* …$/);
    expect(hit.snippet.length).toBeLessThan(200);
    expect(hit).not.toHaveProperty('text');
    expect(hit).not.toHaveProperty('audience');
  });

  it('treats the query as text, not a pattern, and ignores an empty one', () => {
    expect(searchDocs(docs, '.*')).toEqual([]);
    expect(searchDocs(docs, '   ')).toEqual([]);
  });

  it('stops at the limit', () => {
    expect(searchDocs(docs, 'o', 2)).toHaveLength(2);
  });
});

describe('groupDocs', () => {
  it('orders modules for staff first, unknown ones last, guides first inside a module', () => {
    const groups = groupDocs([
      { path: 'p', title: 'Platform', module: 'platform', kind: 'overview' },
      { path: 'z', title: 'Zeta', module: 'zeta', kind: 'guide' },
      { path: 'j', title: 'Journal', module: 'inventory', kind: 'journal' },
      { path: 'o', title: 'Inventory', module: 'inventory', kind: 'overview' },
      { path: 's', title: 'See the stock', module: 'inventory', kind: 'guide' },
      {
        path: 'c',
        title: 'Count the stock',
        module: 'inventory',
        kind: 'guide',
      },
    ]);
    expect(groups.map((group) => group.module)).toEqual([
      'inventory',
      'platform',
      'zeta',
    ]);
    expect(groups[0].docs.map((item) => item.path)).toEqual([
      'c',
      's',
      'o',
      'j',
    ]);
  });
});
