import { describe, expect, it } from 'vitest';
import { checkCatalog, missingKeys } from './catalog.js';

const base = {
  home: {
    title: 'Hello {name}',
    items: '{count, plural, one {# item} other {# items}}',
    rich: 'Click <b>here</b>',
  },
  common: { ok: 'OK' },
};

describe('checkCatalog', () => {
  it('accepts a matching translation, even with missing keys', () => {
    expect(
      checkCatalog(base, {
        home: {
          title: 'Привіт, {name}',
          items:
            '{count, plural, one {# шт} few {# шт} many {# шт} other {# шт}}',
        },
      }),
    ).toEqual([]);
  });
  it('accepts the base against itself', () => {
    expect(checkCatalog(base, base)).toEqual([]);
  });
  it('reports keys the base lacks', () => {
    expect(checkCatalog(base, { home: { extra: 'x' } })).toEqual([
      'home.extra: key does not exist in the base catalog',
    ]);
  });
  it('reports invalid ICU', () => {
    const [problem] = checkCatalog(base, { home: { title: 'Hi {name' } });
    expect(problem).toMatch(/^home\.title: invalid ICU message/);
  });
  it('reports differing arguments, including nested and tags', () => {
    const problems = checkCatalog(base, {
      home: {
        title: 'Hello {user}',
        items: '{total, plural, other {#}}',
        rich: 'Click here',
      },
    });
    expect(problems).toHaveLength(3);
    expect(problems.every((p) => p.includes('arguments differ'))).toBe(true);
  });
  it('reports non-string leaves', () => {
    expect(checkCatalog(base, { common: { ok: 5 } })[0]).toMatch(
      /must be a string/,
    );
  });
});

describe('missingKeys', () => {
  it('lists base keys absent in the translation', () => {
    expect(missingKeys(base, { home: { title: 'x' } })).toEqual([
      'home.items',
      'home.rich',
      'common.ok',
    ]);
  });
});
