import { describe, expect, it } from 'vitest';
import { MAX_MONEY_INPUT, parseCost, parsePrice } from './money';

describe('parseCost with other currencies', () => {
  it('uses the fraction digits of the currency', () => {
    expect(parseCost('1500', 'JPY')).toEqual({ ok: true, amount: 1500n });
    expect(parseCost('1.5', 'JPY')).toEqual({ ok: false, problem: 'invalid' });
    expect(parseCost('1,25', 'GBP')).toEqual({ ok: true, amount: 125n });
  });
});

describe('parseCost', () => {
  it('turns 12,50 into 1250 minor units (two fraction digits)', () => {
    expect(parseCost('12,50', 'UAH')).toEqual({ ok: true, amount: 1250n });
  });

  it('accepts the maximum and rejects one minor unit more', () => {
    expect(parseCost('100000000', 'UAH')).toEqual({
      ok: true,
      amount: MAX_MONEY_INPUT,
    });
    expect(parseCost('100000000.01', 'UAH')).toEqual({
      ok: false,
      problem: 'tooLarge',
    });
  });

  it.each(['', 'abc', '-1', '1.234'])('rejects %j as invalid', (text) => {
    expect(parseCost(text, 'UAH')).toEqual({ ok: false, problem: 'invalid' });
  });
});

describe('parsePrice', () => {
  it('treats empty text as no price', () => {
    expect(parsePrice('  ', 'UAH')).toEqual({ ok: true, amount: null });
  });
  it('parses an amount and rejects zero and garbage', () => {
    expect(parsePrice('12,50', 'UAH')).toEqual({ ok: true, amount: 1250n });
    expect(parsePrice('0', 'UAH')).toEqual({ ok: false, problem: 'zero' });
    expect(parsePrice('abc', 'UAH')).toEqual({ ok: false, problem: 'invalid' });
  });
});
