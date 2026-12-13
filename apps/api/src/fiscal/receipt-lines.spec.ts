import { describe, expect, it } from 'vitest';
import {
  allocateReceiptLines,
  fromStoredLines,
  type ReceiptLineSource,
  toStoredLines,
} from './receipt-lines.js';

const item = (
  name: string,
  numerator: bigint,
  quantity = 1,
  denominator = 1n,
): ReceiptLineSource => ({
  kind: 'item',
  name,
  sku: null,
  quantity,
  numerator,
  denominator,
});

const shipping = (numerator: bigint): ReceiptLineSource => ({
  kind: 'shipping',
  name: '',
  sku: null,
  quantity: 1,
  numerator,
  denominator: 1n,
});

const amounts = (lines: { amount: bigint }[]) => lines.map((l) => l.amount);
const sum = (lines: { amount: bigint }[]) =>
  lines.reduce((acc, l) => acc + l.amount, 0n);

describe('allocateReceiptLines', () => {
  it('keeps the line totals when the amount is their sum', () => {
    const lines = allocateReceiptLines(4_500n, [
      item('Roses', 3_000n, 3),
      item('Tulips', 1_000n),
      shipping(500n),
    ]);
    expect(amounts(lines)).toEqual([3_000n, 1_000n, 500n]);
    expect(lines.map((l) => l.quantity)).toEqual([3, 1, 1]);
  });

  it('spreads an order-level discount in proportion', () => {
    // Lines 6000 + 4000, a 1000 discount on the order: the receipt is 9000.
    const lines = allocateReceiptLines(9_000n, [
      item('A', 6_000n),
      item('B', 4_000n),
    ]);
    expect(amounts(lines)).toEqual([5_400n, 3_600n]);
  });

  it('gives the leftover minor units to the largest remainders', () => {
    // 100 over three equal lines: 33.33 each, one unit left, ties go first.
    const lines = allocateReceiptLines(100n, [
      item('A', 1n),
      item('B', 1n),
      item('C', 1n),
    ]);
    expect(amounts(lines)).toEqual([34n, 33n, 33n]);

    // 10 over 1:2:2 → 2, 4, 4 exactly; 11 → 2.2, 4.4, 4.4 → the 0.4s win.
    expect(
      amounts(
        allocateReceiptLines(11n, [
          item('A', 1n),
          item('B', 2n),
          item('C', 2n),
        ]),
      ),
    ).toEqual([2n, 5n, 4n]);
  });

  it('always adds up exactly and stays within one unit of the exact share', () => {
    const sources = [
      item('A', 1_999n, 7),
      item('B', 3n),
      item('C', 12_345n, 2),
      shipping(4_100n),
    ];
    const value = 1_999n + 3n + 12_345n + 4_100n;
    for (const amount of [1n, 7n, 999n, 10_001n, value, 123_456_789n]) {
      const lines = allocateReceiptLines(amount, sources);
      expect(sum(lines)).toBe(amount);
      lines.forEach((line, i) => {
        const exactTimesValue = amount * sources[i].numerator;
        const low = exactTimesValue / value;
        expect(line.amount >= low && line.amount <= low + 1n).toBe(true);
      });
    }
  });

  it('works with fractions of lines (pieces of a return)', () => {
    // 1 of 3 pieces of a 1000 line, 2 of 4 pieces of a 600 line:
    // 333.33 and 300, together 633.33; the refund is 633.
    const lines = allocateReceiptLines(633n, [
      item('A', 1_000n * 1n, 1, 3n),
      item('B', 600n * 2n, 2, 4n),
    ]);
    expect(amounts(lines)).toEqual([333n, 300n]);
    expect(lines.map((l) => l.quantity)).toEqual([1, 2]);
  });

  it('keeps a free item at 0 and drops a free delivery', () => {
    const lines = allocateReceiptLines(1_000n, [
      item('Paid', 1_000n),
      item('Gift card', 0n),
      shipping(0n),
    ]);
    expect(lines.map((l) => [l.name, l.amount])).toEqual([
      ['Paid', 1_000n],
      ['Gift card', 0n],
    ]);
  });

  it('keeps a paid delivery line', () => {
    const lines = allocateReceiptLines(1_500n, [
      item('A', 1_000n),
      shipping(500n),
    ]);
    expect(lines.map((l) => l.kind)).toEqual(['item', 'shipping']);
  });

  it('shares money over free lines equally between the items', () => {
    const lines = allocateReceiptLines(101n, [
      item('A', 0n, 2),
      shipping(0n),
      item('B', 0n),
    ]);
    expect(lines.map((l) => [l.kind, l.amount])).toEqual([
      ['item', 51n],
      ['item', 50n],
    ]);
  });

  it('allows a zero amount over free lines', () => {
    expect(amounts(allocateReceiptLines(0n, [item('A', 0n)]))).toEqual([0n]);
  });

  it('survives values above 2^53', () => {
    const big = 2n ** 60n;
    const lines = allocateReceiptLines(big + 1n, [
      item('A', big),
      item('B', big),
    ]);
    expect(amounts(lines)).toEqual([big / 2n + 1n, big / 2n]);
  });

  it('rejects inputs that are bugs of the caller', () => {
    expect(() => allocateReceiptLines(-1n, [item('A', 1n)])).toThrow();
    expect(() => allocateReceiptLines(1n, [item('A', -1n)])).toThrow();
    expect(() => allocateReceiptLines(1n, [item('A', 1n, 1, 0n)])).toThrow();
    expect(() => allocateReceiptLines(1n, [item('A', 1n, 0)])).toThrow();
    expect(() => allocateReceiptLines(1n, [shipping(0n)])).toThrow();
    expect(() => allocateReceiptLines(1n, [])).toThrow();
  });
});

describe('stored lines', () => {
  it('round-trips amounts through strings', () => {
    const lines = allocateReceiptLines(2n ** 55n, [item('A', 1n, 2)]);
    const stored = toStoredLines(lines);
    expect(stored[0].amount).toBe((2n ** 55n).toString());
    expect(fromStoredLines(stored)).toEqual(lines);
  });
});
