import { describe, expect, it } from 'vitest';
import { slugify } from './slugify';

describe('slugify', () => {
  it.each([
    ['Троянда Еквадор', 'troianda-ekvador'],
    ['Юрій', 'yurii'],
    ['Згорани', 'zghorany'],
    ["Знам'янка", 'znamianka'],
    ['Знам’янка', 'znamianka'],
    ['Їжак', 'yizhak'],
    ['Єнот', 'yenot'],
    ['Мосія', 'mosiia'],
    ['Гриць і Ґудзик', 'hryts-i-gudzyk'],
    ['Щука, ціна', 'shchuka-tsina'],
    ['Кальварія', 'kalvariia'],
    ['Rose 60 cm', 'rose-60-cm'],
    ['Троянда 60 см', 'troianda-60-sm'],
  ])('%s -> %s', (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it('starts the word with y-forms after a space or hyphen', () => {
    expect(slugify('Ясна-Юлія')).toBe('yasna-yuliia');
  });

  it('collapses and trims hyphens', () => {
    expect(slugify('  --Rose!!  &  Lily--  ')).toBe('rose-lily');
  });

  it('returns an empty string for empty or symbol-only input', () => {
    expect(slugify('')).toBe('');
    expect(slugify('  !!! ')).toBe('');
  });

  it('cuts to the maximum length without a trailing hyphen', () => {
    expect(slugify('abc def', 4)).toBe('abc');
    expect(slugify('a'.repeat(300))).toHaveLength(200);
  });
});
