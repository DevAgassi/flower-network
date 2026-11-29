import { describe, expect, it } from 'vitest';
import {
  duplicateLines,
  noteRequired,
  parseWriteOffQty,
  summarizeWriteOff,
} from './write-offs';

describe('parseWriteOffQty', () => {
  it('accepts whole numbers from 1 to 1 000 000', () => {
    expect(parseWriteOffQty('1')).toBe(1);
    expect(parseWriteOffQty(' 12 ')).toBe(12);
    expect(parseWriteOffQty('1000000')).toBe(1_000_000);
  });

  it.each(['', '0', '-1', '1.5', '1e3', 'abc', '1000001', '00000001'])(
    'rejects %j',
    (text) => {
      expect(parseWriteOffQty(text)).toBeNull();
    },
  );
});

describe('noteRequired', () => {
  it('is true when any line is "other"', () => {
    expect(noteRequired(['wilted', 'other'])).toBe(true);
    expect(noteRequired(['wilted', 'lost'])).toBe(false);
    expect(noteRequired([])).toBe(false);
  });
});

describe('duplicateLines', () => {
  it('flags a repeated variant, batch and reason', () => {
    expect(
      duplicateLines([
        { variantId: 'v1', batchId: null, reason: 'wilted' },
        { variantId: 'v1', batchId: null, reason: 'damaged' },
        { variantId: 'v1', batchId: 'b1', reason: 'wilted' },
        { variantId: 'v1', batchId: null, reason: 'wilted' },
        { variantId: 'v1', batchId: 'b1', reason: 'wilted' },
      ]),
    ).toEqual([3, 4]);
  });

  it('finds none in distinct lines', () => {
    expect(
      duplicateLines([
        { variantId: 'v1', batchId: null, reason: 'wilted' },
        { variantId: 'v2', batchId: null, reason: 'wilted' },
      ]),
    ).toEqual([]);
  });
});

describe('summarizeWriteOff', () => {
  it('sums pieces and counts lines', () => {
    expect(summarizeWriteOff([{ qty: 5 }, { qty: 2 }])).toEqual({
      pieces: 7,
      lines: 2,
    });
  });
});
