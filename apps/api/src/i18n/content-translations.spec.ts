import { describe, expect, it } from 'vitest';
import {
  normalizeTranslations,
  resolveContentLocale,
  UnsupportedLocaleException,
} from './content-translations.js';
import { translationsPatch } from './translations.contract.js';

const LOCALES = ['uk', 'en', 'pt-BR'];

describe('resolveContentLocale', () => {
  it('matches a supported locale, its region and case variants', () => {
    expect(resolveContentLocale('en', LOCALES)).toBe('en');
    expect(resolveContentLocale('en-US', LOCALES)).toBe('en');
    expect(resolveContentLocale('PT-br', LOCALES)).toBe('pt-BR');
  });

  it('gives null (base content) for missing, invalid or unsupported tags', () => {
    expect(resolveContentLocale(undefined, LOCALES)).toBeNull();
    expect(resolveContentLocale(null, LOCALES)).toBeNull();
    expect(resolveContentLocale('  ', LOCALES)).toBeNull();
    expect(resolveContentLocale('not a tag', LOCALES)).toBeNull();
    expect(resolveContentLocale('de', LOCALES)).toBeNull();
  });
});

describe('normalizeTranslations', () => {
  const fields = ['name', 'description'] as const;

  it('stores locales as spelled in LOCALES and fills omitted fields with null', () => {
    const changes = normalizeTranslations(
      { EN: { name: ' Red rose ' }, 'pt-br': { description: 'Rosa' } },
      fields,
      LOCALES,
    );
    expect([...changes]).toEqual([
      ['en', { name: 'Red rose', description: null }],
      ['pt-BR', { name: null, description: 'Rosa' }],
    ]);
  });

  it('turns null and all-empty objects into deletes', () => {
    const changes = normalizeTranslations(
      { en: null, uk: { name: '  ', description: null }, 'pt-BR': {} },
      fields,
      LOCALES,
    );
    expect([...changes]).toEqual([
      ['en', null],
      ['uk', null],
      ['pt-BR', null],
    ]);
  });

  it('rejects a locale outside LOCALES with code unsupported_locale', () => {
    let error: unknown;
    try {
      normalizeTranslations(
        { en: { name: 'Rose' }, de: null },
        fields,
        LOCALES,
      );
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(UnsupportedLocaleException);
    expect((error as UnsupportedLocaleException).getResponse()).toMatchObject({
      statusCode: 400,
      code: 'unsupported_locale',
    });
  });

  it('does not match a base language: en-US is not en', () => {
    expect(() =>
      normalizeTranslations({ 'en-US': { name: 'Rose' } }, fields, LOCALES),
    ).toThrow(UnsupportedLocaleException);
  });

  it('rejects one locale written twice', () => {
    expect(() =>
      normalizeTranslations(
        { en: { name: 'Rose' }, EN: { name: 'Rose' } },
        fields,
        LOCALES,
      ),
    ).toThrow(/given twice/);
  });
});

describe('translationsPatch', () => {
  const schema = translationsPatch({ name: 5 }, 'TestTranslationInput');

  it('accepts objects and null per locale', () => {
    expect(schema.parse({ en: { name: 'Rose' }, uk: null })).toEqual({
      en: { name: 'Rose' },
      uk: null,
    });
  });

  it('rejects unknown fields and too long values', () => {
    expect(schema.safeParse({ en: { title: 'Rose' } }).success).toBe(false);
    expect(schema.safeParse({ en: { name: 'Roses!' } }).success).toBe(false);
  });

  it('limits the number of locales', () => {
    const many = Object.fromEntries(
      Array.from({ length: 21 }, (_, i) => [`x${i}`, null]),
    );
    expect(schema.safeParse(many).success).toBe(false);
  });
});
