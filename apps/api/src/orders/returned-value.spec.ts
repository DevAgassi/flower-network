import { describe, expect, it } from 'vitest';
import { returnedValue, type ValuedLine } from './returned-value.js';

const lines: ValuedLine[] = [
  { id: 'a', qty: 3, total: 30_000n },
  { id: 'b', qty: 1, total: 10_000n },
];

describe('returnedValue', () => {
  it('is zero when nothing came back', () => {
    expect(returnedValue(lines, 0n, new Map())).toBe(0n);
  });

  it('takes the line total per piece without order-level adjustments', () => {
    expect(returnedValue(lines, 0n, new Map([['a', 1]]))).toBe(10_000n);
    expect(
      returnedValue(
        lines,
        0n,
        new Map([
          ['a', 2],
          ['b', 1],
        ]),
      ),
    ).toBe(30_000n);
  });

  it('shares an order-level discount in proportion to the line totals', () => {
    // Goods 40 000 - 4 000 = 36 000; one piece of `a` is 10 000 of 40 000.
    expect(returnedValue(lines, -4_000n, new Map([['a', 1]]))).toBe(9_000n);
  });

  it('shares an order-level charge the same way', () => {
    expect(returnedValue(lines, 2_000n, new Map([['b', 1]]))).toBe(10_500n);
  });

  it('rounds down once over all returned pieces', () => {
    const odd: ValuedLine[] = [{ id: 'x', qty: 3, total: 10_000n }];
    // 10 000 / 3 = 3 333.33…
    expect(returnedValue(odd, 0n, new Map([['x', 1]]))).toBe(3_333n);
    expect(returnedValue(odd, 0n, new Map([['x', 2]]))).toBe(6_666n);
  });

  it('equals the goods total exactly when everything came back', () => {
    const odd: ValuedLine[] = [
      { id: 'x', qty: 3, total: 10_000n },
      { id: 'y', qty: 7, total: 9_999n },
    ];
    expect(
      returnedValue(
        odd,
        -1_001n,
        new Map([
          ['x', 3],
          ['y', 7],
        ]),
      ),
    ).toBe(10_000n + 9_999n - 1_001n);
  });

  it('is zero for free goods', () => {
    expect(
      returnedValue([{ id: 'f', qty: 1, total: 0n }], 0n, new Map([['f', 1]])),
    ).toBe(0n);
  });

  it('is zero when an order discount ate the whole goods total', () => {
    expect(returnedValue(lines, -40_000n, new Map([['a', 3]]))).toBe(0n);
  });

  it('throws on a quantity above the line or an unknown line', () => {
    expect(() => returnedValue(lines, 0n, new Map([['b', 2]]))).toThrow();
    expect(() => returnedValue(lines, 0n, new Map([['a', 1.5]]))).toThrow();
    expect(() => returnedValue(lines, 0n, new Map([['zz', 1]]))).toThrow();
  });
});
