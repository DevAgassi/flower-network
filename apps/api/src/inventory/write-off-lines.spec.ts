import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  assertNoteForOther,
  formatWriteOffNumber,
  ledgerOrder,
  shareCost,
  writeOffTotal,
} from './write-off-lines.js';

describe('write-off lines', () => {
  it('formats the number', () => {
    expect(formatWriteOffNumber(7)).toBe('WO-7');
  });

  it('costs a line by its shares and a document by its lines', () => {
    const at = new Date();
    const cost = shareCost([
      { batchId: 'a', qty: 3, unitCost: 100n, receivedAt: at },
      { batchId: 'b', qty: 2, unitCost: 250n, receivedAt: at },
    ]);
    expect(cost).toBe(800n);
    expect(writeOffTotal([cost, 200n])).toBe(1000n);
    expect(writeOffTotal([])).toBe(0n);
  });

  it('puts pinned lines first and keeps the order inside each group', () => {
    const lines = [
      { n: 1, batchId: null },
      { n: 2, batchId: 'x' },
      { n: 3, batchId: null },
      { n: 4, batchId: 'y' },
    ];
    expect(ledgerOrder(lines).map((l) => l.n)).toEqual([2, 4, 1, 3]);
  });

  it('requires a note only for the reason other', () => {
    expect(() =>
      assertNoteForOther([{ reason: 'wilted' }], null),
    ).not.toThrow();
    expect(() => assertNoteForOther([{ reason: 'other' }], 'x')).not.toThrow();
    expect(() => assertNoteForOther([{ reason: 'other' }], null)).toThrow(
      BadRequestException,
    );
    expect(() => assertNoteForOther([{ reason: 'other' }], '  ')).toThrow(
      BadRequestException,
    );
  });
});
