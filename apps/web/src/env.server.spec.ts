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
      SITE_URL: 'http://localhost:3000',
      LOCALES: ['en', 'uk'],
      DEFAULT_LOCALE: 'en',
    });
  });

  it('defaults MAP_TILE_URL and requires its placeholders', () => {
    expect(envSchema.safeParse({}).data?.MAP_TILE_URL).toBe(
      'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    );
    expect(
      issuePaths({ MAP_TILE_URL: 'https://tiles.example/map.png' }),
    ).toContain('MAP_TILE_URL');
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

  it('requires SITE_URL in production and drops its trailing slash', () => {
    expect(issuePaths({ NODE_ENV: 'production' })).toContain('SITE_URL');
    const result = envSchema.safeParse({
      SITE_URL: 'https://shop.example.com/',
    });
    expect(result.data?.SITE_URL).toBe('https://shop.example.com');
  });

  it('requires API_URL in production', () => {
    expect(issuePaths({ NODE_ENV: 'production' })).toContain('API_URL');
  });
});
