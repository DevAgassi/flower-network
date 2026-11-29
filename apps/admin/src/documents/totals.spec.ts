import { describe, expect, it } from 'vitest';
import { documentTotal, lineTotal } from './totals';

describe('lineTotal', () => {
  it('multiplies quantity by unit cost', () => {
    expect(lineTotal(3, 1250n)).toBe(3750n);
    expect(lineTotal(5, 0n)).toBe(0n);
  });

  it('stays exact beyond 2^53', () => {
    // 1 000 000 pieces x 10 000 000 000 minor units = 10^16 > 2^53
    expect(lineTotal(1_000_000, 10_000_000_000n)).toBe(10_000_000_000_000_000n);
    expect(lineTotal(999_999, 9_999_999_999n)).toBe(9_999_989_999_000_001n);
  });
});

describe('documentTotal', () => {
  it('sums the lines', () => {
    expect(
      documentTotal([
        { qty: 2, unitCost: 1000n },
        { qty: 1, unitCost: 550n },
      ]),
    ).toBe(2550n);
  });

  it('is 0 without lines', () => {
    expect(documentTotal([])).toBe(0n);
  });

  it('keeps every digit of a sum above 2^53', () => {
    const big = lineTotal(1_000_000, 10_000_000_000n);
    expect(
      documentTotal([
        { qty: 1, unitCost: big },
        { qty: 1, unitCost: 1n },
      ]),
    ).toBe(10_000_000_000_000_001n);
  });
});
