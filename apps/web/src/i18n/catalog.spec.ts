import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkCatalog } from '@flower/i18n/catalog';
import { describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, '../../messages');
const read = (file: string): object =>
  JSON.parse(readFileSync(join(dir, file), 'utf8'));

const en = read('en.json');
const translations = readdirSync(dir).filter(
  (file) => file.endsWith('.json') && file !== 'en.json',
);

describe('message catalogs', () => {
  it('en.json is valid ICU', () => {
    expect(checkCatalog(en, en)).toEqual([]);
  });

  it.each(translations)(
    '%s has no unknown keys and no broken placeholders',
    (file) => {
      expect(checkCatalog(en, read(file))).toEqual([]);
    },
  );
});
