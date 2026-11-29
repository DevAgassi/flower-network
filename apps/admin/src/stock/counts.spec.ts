import { describe, expect, it } from 'vitest';
import {
  countDifference,
  parseCounted,
  stockToAdd,
  summarizeCount,
} from './counts';

describe('parseCounted', () => {
  it('accepts whole numbers from 0 to 1 000 000', () => {
    expect(parseCounted('0')).toBe(0);
    expect(parseCounted(' 12 ')).toBe(12);
    expect(parseCounted('1000000')).toBe(1_000_000);
  });

  it('rejects empty, fractional, negative, too large and text', () => {
    for (const text of ['', ' ', '1.5', '-1', '1000001', 'x']) {
      expect(parseCounted(text)).toBeNull();
    }
  });
});

describe('countDifference', () => {
  it('is counted minus expected', () => {
    expect(countDifference(7, 10)).toBe(-3);
    expect(countDifference(12, 10)).toBe(2);
    expect(countDifference(0, 0)).toBe(0);
  });

  it('is null while either side is unknown', () => {
    expect(countDifference(null, 10)).toBeNull();
    expect(countDifference(5, null)).toBeNull();
  });
});

describe('summarizeCount', () => {
  it('counts differing lines, shortages and surpluses', () => {
    expect(
      summarizeCount([
        { differenceQty: -3 },
        { differenceQty: 0 },
        { differenceQty: 2 },
        { differenceQty: -1 },
      ]),
    ).toEqual({ differing: 3, short: 4, found: 2 });
  });

  it('reports no differences for an exact count', () => {
    expect(summarizeCount([{ differenceQty: 0 }])).toEqual({
      differing: 0,
      short: 0,
      found: 0,
    });
  });
});

describe('stockToAdd', () => {
  const stock = [
    { variantId: 'a', physicalQty: 5 },
    { variantId: 'b', physicalQty: 0 },
    { variantId: 'c', physicalQty: 2 },
    { variantId: 'd', physicalQty: 9 },
  ];

  it('skips empty shelves and variants already on the form', () => {
    expect(stockToAdd(stock, new Set(['c']), 10)).toEqual({
      add: [stock[0], stock[3]],
      truncated: false,
    });
  });

  it('stops at the room left and says so', () => {
    expect(stockToAdd(stock, new Set(), 2)).toEqual({
      add: [stock[0], stock[2]],
      truncated: true,
    });
  });

  it('adds nothing without room', () => {
    expect(stockToAdd(stock, new Set(), 0)).toEqual({
      add: [],
      truncated: true,
    });
  });
});
