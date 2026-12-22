import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { phoneContains, phoneDigits } from './phone-search.js';

describe('phoneDigits', () => {
  it('keeps only the digits, whatever the spacing', () => {
    expect(phoneDigits('050 000')).toBe('050000');
    expect(phoneDigits('+380 (50) 000')).toBe('38050000');
    expect(phoneDigits('050.123-45/67')).toBe('0501234567');
  });

  it('is null below three digits', () => {
    expect(phoneDigits('12')).toBeNull();
    expect(phoneDigits('')).toBeNull();
  });

  it.each(['olena1985@example.com', 'R123456789', 'Олена 050', '050_123'])(
    'is null for a text that is no phone: %s',
    (q) => {
      expect(phoneDigits(q)).toBeNull();
    },
  );
});

describe('phoneContains', () => {
  it('passes only the digits of the term, as a parameter', () => {
    const condition = phoneContains(sql.identifier('phone'), '050-12 3');
    const query = new PgDialect().sqlToQuery(condition!);
    expect(query.params).toEqual(['%050123%']);
    expect(query.sql).toBe(
      `regexp_replace("phone", '[^0-9]', '', 'g') like $1`,
    );
  });

  it('is no condition when the term is no phone', () => {
    expect(phoneContains(sql.identifier('phone'), 'Olena 123')).toBeUndefined();
  });
});
