import { describe, expect, it } from 'vitest';
import {
  currencyFractionDigits,
  formatMoney,
  minorToDecimal,
  parseMoneyInput,
  toMinorUnits,
} from './money.js';

/** Intl uses narrow no-break spaces as group separators in some locales. */
const plainSpaces = (s: string) => s.replace(/[  ]/g, ' ');

describe('minorToDecimal', () => {
  it.each([
    [123456n, 2, '1234.56'],
    [100n, 2, '1.00'],
    [5n, 2, '0.05'],
    [0n, 2, '0.00'],
    [-5n, 2, '-0.05'],
    [-123456n, 2, '-1234.56'],
    [7n, 0, '7'],
    [-7n, 0, '-7'],
    [1n, 3, '0.001'],
  ])('%s with %i digits → %s', (amount, digits, expected) => {
    expect(minorToDecimal(amount, digits)).toBe(expected);
  });

  it('stays exact above Number.MAX_SAFE_INTEGER', () => {
    expect(minorToDecimal(123456789012345678901n, 2)).toBe(
      '1234567890123456789.01',
    );
  });
});

describe('toMinorUnits', () => {
  it('accepts bigint and integer strings', () => {
    expect(toMinorUnits(42n)).toBe(42n);
    expect(toMinorUnits('-42')).toBe(-42n);
    expect(toMinorUnits('9007199254740993')).toBe(9007199254740993n);
  });

  it.each(['', '1.5', '1e3', ' 1', 'abc', '--1'])('rejects %j', (value) => {
    expect(() => toMinorUnits(value)).toThrow(RangeError);
  });
});

describe('currencyFractionDigits', () => {
  it('follows ISO 4217', () => {
    expect(currencyFractionDigits('UAH')).toBe(2);
    expect(currencyFractionDigits('JPY')).toBe(0);
    expect(currencyFractionDigits('KWD')).toBe(3);
  });

  it('rejects a malformed code', () => {
    expect(() => currencyFractionDigits('hryvnia')).toThrow(RangeError);
  });
});

describe('formatMoney', () => {
  it('formats kopecks in Ukrainian and English', () => {
    expect(plainSpaces(formatMoney(123456n, 'UAH', 'uk'))).toBe('1 234,56 ₴');
    expect(plainSpaces(formatMoney('123456', 'UAH', 'en'))).toBe(
      'UAH 1,234.56',
    );
  });

  it('keeps trailing zeros and negative amounts', () => {
    expect(plainSpaces(formatMoney(100n, 'UAH', 'en'))).toBe('UAH 1.00');
    expect(plainSpaces(formatMoney(-5n, 'UAH', 'en'))).toBe('-UAH 0.05');
  });

  it('uses the currency minor units', () => {
    expect(plainSpaces(formatMoney(1500n, 'JPY', 'en'))).toBe('¥1,500');
  });

  it('does not round amounts beyond double precision', () => {
    // 2^53 + 1 kopecks: a double would print ...992 or ...994.
    expect(plainSpaces(formatMoney(9007199254740993n, 'UAH', 'en'))).toBe(
      'UAH 90,071,992,547,409.93',
    );
  });

  it('rejects a non-integer string amount', () => {
    expect(() => formatMoney('12.50', 'UAH', 'en')).toThrow(RangeError);
  });
});

describe('parseMoneyInput', () => {
  it.each([
    ['12', 2, 1200n],
    ['12.5', 2, 1250n],
    ['12,50', 2, 1250n],
    ['0.05', 2, 5n],
    ['12.', 2, 1200n],
    ['1 234,56', 2, 123456n],
    ['1\u00a0234,56', 2, 123456n],
    ['1\u202f234,56', 2, 123456n],
    ['007', 2, 700n],
    ['99999999999999999999.99', 2, 9999999999999999999999n],
    ['12', 0, 12n],
    ['12.', 0, 12n],
    ['5', 3, 5000n],
  ])('parses %j with %i digits as %s', (text, digits, expected) => {
    expect(parseMoneyInput(text, digits)).toBe(expected);
  });

  it.each([
    ['-1', 2],
    ['+1', 2],
    ['1.234', 2],
    ['1,234.56', 2],
    ['1.2.3', 2],
    ['abc', 2],
    ['12abc', 2],
    ['', 2],
    ['   ', 2],
    ['.5', 2],
    ['.', 2],
    ['12.5', 0],
    ['12,5', 0],
    ['1e3', 2],
  ])('rejects %j with %i digits', (text, digits) => {
    expect(parseMoneyInput(text, digits)).toBeNull();
  });
});
