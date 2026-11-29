import { describe, expect, it } from 'vitest';
import { MAX_MONEY_INPUT, parseCost } from './money';

describe('parseCost', () => {
  it('turns 12,50 into 1250 kopecks', () => {
    expect(parseCost('12,50')).toEqual({ ok: true, kopecks: 1250n });
  });

  it('accepts the maximum and rejects one kopeck more', () => {
    expect(parseCost('100000000')).toEqual({
      ok: true,
      kopecks: MAX_MONEY_INPUT,
    });
    expect(parseCost('100000000.01')).toEqual({
      ok: false,
      problem: 'tooLarge',
    });
  });

  it.each(['', 'abc', '-1', '1.234'])('rejects %j as invalid', (text) => {
    expect(parseCost(text)).toEqual({ ok: false, problem: 'invalid' });
  });
});
