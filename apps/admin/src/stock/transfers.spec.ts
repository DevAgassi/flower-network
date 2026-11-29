import { describe, expect, it } from 'vitest';
import { missingLines, missingQty, parseReceived } from './transfers';

describe('missingQty', () => {
  it('is sent minus received, never negative', () => {
    expect(missingQty(10, 8)).toBe(2);
    expect(missingQty(10, 10)).toBe(0);
    expect(missingQty(10, 12)).toBe(0);
  });
});

describe('parseReceived', () => {
  it('accepts whole numbers from 0 to the sent quantity', () => {
    expect(parseReceived('0', 5)).toBe(0);
    expect(parseReceived(' 5 ', 5)).toBe(5);
  });

  it('rejects empty, fractional, negative, too large and text', () => {
    for (const text of ['', '1.5', '-1', '6', 'x', '1e2']) {
      expect(parseReceived(text, 5)).toBeNull();
    }
  });
});

describe('missingLines', () => {
  it('keeps only lines with missing pieces', () => {
    const line = { sku: 'S', productName: 'Rose' };
    expect(
      missingLines([
        { ...line, variantId: 'a', qtySent: 5, qtyReceived: 3 },
        { ...line, variantId: 'b', qtySent: 5, qtyReceived: 5 },
      ]),
    ).toEqual([
      { ...line, variantId: 'a', qtySent: 5, qtyReceived: 3, missing: 2 },
    ]);
  });
});
