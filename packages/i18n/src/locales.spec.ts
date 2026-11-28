import { describe, expect, it } from 'vitest';
import {
  exactLocale,
  matchLocale,
  parseAcceptLanguage,
  parseLocaleList,
  resolveLocale,
} from './locales.js';

describe('parseLocaleList', () => {
  it('trims, drops empties, canonicalizes and dedupes', () => {
    expect(parseLocaleList(' en, UK ,,uk,en-gb ')).toEqual([
      'en',
      'uk',
      'en-GB',
    ]);
  });
  it('names the invalid tag', () => {
    expect(() => parseLocaleList('en,not a tag')).toThrow(/not a tag/);
  });
  it('throws on an empty list', () => {
    expect(() => parseLocaleList(' , ')).toThrow(/at least one/);
  });
});

describe('matchLocale', () => {
  const locales = ['en-GB', 'uk'];
  it('matches exactly, case-insensitively', () => {
    expect(matchLocale('UK', locales)).toBe('uk');
    expect(matchLocale('en-gb', locales)).toBe('en-GB');
  });
  it('falls back to the base language', () => {
    expect(matchLocale('uk-UA', locales)).toBe('uk');
  });
  it('matches a regional supported tag by base language', () => {
    expect(matchLocale('en', locales)).toBe('en-GB');
    expect(matchLocale('en-US', locales)).toBe('en-GB');
  });
  it('prefers exact over base', () => {
    expect(matchLocale('en-US', ['en', 'en-US'])).toBe('en-US');
  });
  it('returns undefined for unsupported or invalid tags', () => {
    expect(matchLocale('pl', locales)).toBeUndefined();
    expect(matchLocale('!!', locales)).toBeUndefined();
    expect(matchLocale('', locales)).toBeUndefined();
  });
});

describe('exactLocale', () => {
  it('matches case-insensitively and returns the configured spelling', () => {
    expect(exactLocale('PT-br', ['en', 'pt-BR'])).toBe('pt-BR');
  });
  it('does not match by base language, and ignores invalid tags', () => {
    expect(exactLocale('uk-UA', ['uk'])).toBeUndefined();
    expect(exactLocale('pt', ['pt-BR'])).toBeUndefined();
    expect(exactLocale('not a tag', ['en'])).toBeUndefined();
  });
});

describe('parseAcceptLanguage', () => {
  it('orders by q, stable for equal q', () => {
    expect(parseAcceptLanguage('en;q=0.8, uk-UA, pl;q=0.8,de;q=0.9')).toEqual([
      'uk-UA',
      'de',
      'en',
      'pl',
    ]);
  });
  it('ignores *, q=0, malformed q and invalid tags', () => {
    expect(
      parseAcceptLanguage('*, fr;q=0, de;q=abc, !!, en;q=2, uk ; q=0.5'),
    ).toEqual(['uk']);
  });
  it('handles empty input', () => {
    expect(parseAcceptLanguage(undefined)).toEqual([]);
    expect(parseAcceptLanguage('')).toEqual([]);
  });
  it('caps the number of entries', () => {
    const header = Array.from({ length: 500 }, () => 'en').join(',');
    expect(parseAcceptLanguage(header)).toHaveLength(20);
  });
});

describe('resolveLocale', () => {
  const config = { locales: ['en', 'uk'], defaultLocale: 'en' };
  it('prefers candidates in order', () => {
    expect(
      resolveLocale(
        { candidates: [null, 'uk', 'en'], acceptLanguage: 'en' },
        config,
      ),
    ).toBe('uk');
  });
  it('skips unsupported candidates', () => {
    expect(
      resolveLocale(
        { candidates: ['pl'], acceptLanguage: 'uk-UA,uk;q=0.9,en;q=0.8' },
        config,
      ),
    ).toBe('uk');
  });
  it('uses Accept-Language by q and skips unsupported tags', () => {
    expect(
      resolveLocale({ candidates: [], acceptLanguage: 'pl,uk;q=0.5' }, config),
    ).toBe('uk');
  });
  it('falls back to the default', () => {
    expect(
      resolveLocale({ candidates: [] }, { ...config, defaultLocale: 'uk' }),
    ).toBe('uk');
    expect(
      resolveLocale({ candidates: ['de'], acceptLanguage: 'de' }, config),
    ).toBe('en');
  });
});
