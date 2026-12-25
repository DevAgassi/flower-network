import { describe, expect, it } from 'vitest';
import { envSchema } from './env.server';

function issuePaths(input: Record<string, string>): string[] {
  const result = envSchema.safeParse(input);
  if (result.success) return [];
  return result.error.issues.map((issue) => issue.path.join('.'));
}

describe('envSchema', () => {
  it('applies development defaults', () => {
    const result = envSchema.safeParse({});
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      NODE_ENV: 'development',
      API_URL: 'http://localhost:3001',
      LOCALES: ['en', 'uk'],
      DEFAULT_LOCALE: 'en',
    });
  });

  it('canonicalizes and dedupes LOCALES', () => {
    const result = envSchema.safeParse({ LOCALES: ' en , uk-ua, en ' });
    expect(result.success).toBe(true);
    expect(result.data?.LOCALES).toEqual(['en', 'uk-UA']);
  });

  it('rejects an invalid language tag in LOCALES', () => {
    expect(issuePaths({ LOCALES: 'en,not a tag!' })).toContain('LOCALES');
  });

  it('treats an empty LOCALES as unset', () => {
    const result = envSchema.safeParse({ LOCALES: '' });
    expect(result.success).toBe(true);
    expect(result.data?.LOCALES).toEqual(['en', 'uk']);
  });

  it('rejects a DEFAULT_LOCALE that is not in LOCALES', () => {
    expect(issuePaths({ LOCALES: 'en', DEFAULT_LOCALE: 'uk' })).toContain(
      'DEFAULT_LOCALE',
    );
  });

  it('matches DEFAULT_LOCALE case-insensitively and spells it as in LOCALES', () => {
    const result = envSchema.safeParse({
      LOCALES: 'en,uk',
      DEFAULT_LOCALE: 'UK',
    });
    expect(result.success).toBe(true);
    expect(result.data?.DEFAULT_LOCALE).toBe('uk');
  });

  it('rejects a DEFAULT_LOCALE that is only the base language of a listed locale', () => {
    expect(issuePaths({ LOCALES: 'uk', DEFAULT_LOCALE: 'uk-UA' })).toContain(
      'DEFAULT_LOCALE',
    );
  });

  it('knows the storefront in production only when it is set', () => {
    const production = {
      NODE_ENV: 'production',
      API_URL: 'http://api:3001',
    };
    expect(envSchema.parse({}).STOREFRONT_URL).toBe('http://localhost:3000');
    expect(envSchema.parse(production).STOREFRONT_URL).toBeUndefined();
    expect(
      envSchema.parse({
        ...production,
        STOREFRONT_URL: 'https://shop.example.com/',
      }).STOREFRONT_URL,
    ).toBe('https://shop.example.com');
  });

  it('requires API_URL in production', () => {
    expect(issuePaths({ NODE_ENV: 'production' })).toContain('API_URL');
  });

  describe('DOCS_EDITING', () => {
    const production = {
      NODE_ENV: 'production',
      API_URL: 'https://api.example.com',
    };
    const github = {
      DOCS_EDITING: 'github',
      DOCS_GITHUB_TOKEN: 'github_pat_1',
      DOCS_GITHUB_REPOSITORY: 'acme/shop',
    };

    it('is off by default, also in production', () => {
      expect(envSchema.parse({}).DOCS_EDITING).toBe('none');
      expect(envSchema.parse(production).DOCS_EDITING).toBe('none');
    });

    it('refuses the fake in production only', () => {
      expect(issuePaths({ DOCS_EDITING: 'fake' })).toEqual([]);
      expect(issuePaths({ ...production, DOCS_EDITING: 'fake' })).toEqual([
        'DOCS_EDITING',
      ]);
    });

    it('requires the token and the repository with github', () => {
      expect(issuePaths({ DOCS_EDITING: 'github' })).toEqual([
        'DOCS_GITHUB_TOKEN',
        'DOCS_GITHUB_REPOSITORY',
      ]);
      expect(envSchema.parse({ ...production, ...github })).toMatchObject({
        ...github,
        DOCS_GITHUB_BRANCH: 'main',
      });
    });

    it.each(['shop', 'https://github.com/acme/shop', 'acme/shop/pulls'])(
      'rejects %s as a repository',
      (DOCS_GITHUB_REPOSITORY) => {
        expect(issuePaths({ ...github, DOCS_GITHUB_REPOSITORY })).toEqual([
          'DOCS_GITHUB_REPOSITORY',
        ]);
      },
    );
  });
});
