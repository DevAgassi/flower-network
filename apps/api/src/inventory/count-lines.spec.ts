import { describe, expect, it } from 'vitest';
import {
  costTotals,
  difference,
  formatStockCountNumber,
  type LatestBatch,
  movingLines,
  resolveLatestBatches,
} from './count-lines.js';

describe('stock count lines', () => {
  it('formats the number', () => {
    expect(formatStockCountNumber(7)).toBe('SC-7');
  });

  it('computes the difference with its sign', () => {
    expect(difference({ expectedQty: 5, countedQty: 3 })).toBe(-2);
    expect(difference({ expectedQty: 5, countedQty: 9 })).toBe(4);
    expect(difference({ expectedQty: 5, countedQty: 5 })).toBe(0);
  });

  it('moves only lines with a difference and keeps their order', () => {
    const lines = [
      { n: 1, expectedQty: 5, countedQty: 5 },
      { n: 2, expectedQty: 5, countedQty: 1 },
      { n: 3, expectedQty: 0, countedQty: 0 },
      { n: 4, expectedQty: 0, countedQty: 2 },
    ];
    expect(movingLines(lines).map((l) => l.n)).toEqual([2, 4]);
    expect(movingLines([])).toEqual([]);
  });

  it('splits the cost into shortage and surplus', () => {
    expect(
      costTotals([
        { diff: -2, cost: 200n },
        { diff: 3, cost: 900n },
        { diff: 0, cost: 0n },
        { diff: -1, cost: 50n },
      ]),
    ).toEqual({ shortageCost: 250n, surplusCost: 900n });
    expect(costTotals([])).toEqual({ shortageCost: 0n, surplusCost: 0n });
  });

  it('takes the location batch, then the network batch, then cost 0 now', () => {
    const at = new Date('2026-01-01T00:00:00Z');
    const now = new Date('2026-06-01T00:00:00Z');
    const local: LatestBatch = { unitCost: 100n, receivedAt: at };
    const network: LatestBatch = { unitCost: 300n, receivedAt: at };
    const picked = resolveLatestBatches(
      ['a', 'b', 'c'],
      new Map([['a', local]]),
      new Map([
        ['a', network],
        ['b', network],
      ]),
      now,
    );
    expect(picked.get('a')).toBe(local);
    expect(picked.get('b')).toBe(network);
    expect(picked.get('c')).toEqual({ unitCost: 0n, receivedAt: now });
  });
});
