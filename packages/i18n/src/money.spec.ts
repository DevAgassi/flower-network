import { describe, expect, it } from 'vitest';
import {
  currencyFractionDigits,
  formatMoney,
  minorToDecimal,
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
