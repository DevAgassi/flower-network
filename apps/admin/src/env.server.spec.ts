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
      TIME_ZONE: 'Europe/Kyiv',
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

  it('rejects an unknown TIME_ZONE', () => {
    expect(issuePaths({ TIME_ZONE: 'Mars/Base' })).toContain('TIME_ZONE');
  });

  it.each(['UTC', 'America/New_York'])('accepts the TIME_ZONE %s', (zone) => {
    const result = envSchema.safeParse({ TIME_ZONE: zone });
    expect(result.success).toBe(true);
    expect(result.data?.TIME_ZONE).toBe(zone);
  });

  it('requires API_URL in production', () => {
    expect(issuePaths({ NODE_ENV: 'production' })).toContain('API_URL');
  });
});
