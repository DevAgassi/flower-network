import { describe, expect, it } from 'vitest';
import { pickDefaultLocale } from './locales.js';

describe('pickDefaultLocale', () => {
  const locales = ['en', 'uk'];

  it('uses the network default when the app deploys it', () => {
    expect(pickDefaultLocale('uk', locales, 'en')).toBe('uk');
  });

  it('falls back to DEFAULT_LOCALE without a network default', () => {
    expect(pickDefaultLocale(null, locales, 'en')).toBe('en');
  });

  it('falls back when the app does not deploy the network default', () => {
    expect(pickDefaultLocale('de', locales, 'en')).toBe('en');
  });
});
