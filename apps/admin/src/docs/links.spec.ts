import { describe, expect, it } from 'vitest';
import { REPOSITORY_URL, resolveDocLink } from './links';

const FROM = 'modules/inventory/guides/stock';

describe('resolveDocLink', () => {
  it('opens another document in the admin, keeping the anchor', () => {
    expect(resolveDocLink(FROM, 'transfers.md')).toEqual({
      kind: 'doc',
      path: 'modules/inventory/guides/transfers',
      hash: undefined,
    });
    expect(resolveDocLink(FROM, '../ledger.md#movement-types')).toEqual({
      kind: 'doc',
      path: 'modules/inventory/ledger',
      hash: 'movement-types',
    });
    expect(resolveDocLink('apps/admin', '../README.md')).toEqual({
      kind: 'doc',
      path: 'README',
      hash: undefined,
    });
  });

  it('decodes encoded characters in the path', () => {
    expect(resolveDocLink(FROM, 'my%20guide.md')).toMatchObject({
      kind: 'doc',
      path: 'modules/inventory/guides/my guide',
    });
  });

  it('sends code and files outside docs/ to GitHub', () => {
    expect(
      resolveDocLink('apps/admin', '../../apps/admin/src/router.tsx'),
    ).toEqual({
      kind: 'external',
      href: `${REPOSITORY_URL}/blob/main/apps/admin/src/router.tsx`,
    });
    expect(
      resolveDocLink(
        'modules/platform/README',
        '../../../ROADMAP.md#3-feature-registry',
      ),
    ).toEqual({
      kind: 'external',
      href: `${REPOSITORY_URL}/blob/main/ROADMAP.md#3-feature-registry`,
    });
    expect(resolveDocLink(FROM, '/ROADMAP.md')).toEqual({
      kind: 'external',
      href: `${REPOSITORY_URL}/blob/main/ROADMAP.md`,
    });
  });

  it('sends templates and non-Markdown files in docs/ to GitHub', () => {
    expect(resolveDocLink('README', '_templates/guide.md')).toEqual({
      kind: 'external',
      href: `${REPOSITORY_URL}/blob/main/docs/_templates/guide.md`,
    });
  });

  it('keeps in-page anchors', () => {
    expect(resolveDocLink(FROM, '#problems')).toEqual({
      kind: 'anchor',
      hash: 'problems',
    });
  });

  it('opens web pages and mail addresses as they are', () => {
    expect(resolveDocLink(FROM, 'https://vite.dev/guide/')).toEqual({
      kind: 'external',
      href: 'https://vite.dev/guide/',
    });
    expect(resolveDocLink(FROM, 'mailto:team@example.com')).toEqual({
      kind: 'external',
      href: 'mailto:team@example.com',
    });
  });

  it('renders text for other protocols, empty links and paths above the repository', () => {
    expect(resolveDocLink(FROM, 'javascript:alert(1)')).toEqual({
      kind: 'text',
    });
    expect(resolveDocLink(FROM, '')).toEqual({ kind: 'text' });
    expect(resolveDocLink(FROM, '#')).toEqual({ kind: 'text' });
    expect(resolveDocLink(FROM, '//evil.example/x')).toEqual({ kind: 'text' });
    expect(resolveDocLink(FROM, '../../../../../etc/passwd')).toEqual({
      kind: 'text',
    });
  });
});
