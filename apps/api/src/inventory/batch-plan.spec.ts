import { describe, expect, it } from 'vitest';
import { type OpenBatch, planBatches } from './batch-plan.js';
import { stockKey, type StockMovementLine } from './stock-plan.js';

const L1 = '0190a000-0000-7000-8000-000000000001';
const V1 = '0190b000-0000-7000-8000-00000000000a';
const V2 = '0190b000-0000-7000-8000-00000000000b';
const K1 = stockKey({ locationId: L1, variantId: V1 });
const K2 = stockKey({ locationId: L1, variantId: V2 });

const NOW = new Date('2026-11-29T10:00:00Z');
const day = (d: number) => new Date(Date.UTC(2026, 10, d));

function batch(
  id: string,
  receivedAt: Date,
  qtyRemaining: number,
  unitCost = 100n,
  variantId = V1,
): OpenBatch {
  return { id, locationId: L1, variantId, receivedAt, qtyRemaining, unitCost };
}

function line(qty: number, over: Partial<StockMovementLine> = {}) {
  return {
    locationId: L1,
    variantId: V1,
    type: qty > 0 ? 'receipt' : 'sale_pos',
    qty,
    ...over,
  } as StockMovementLine;
}

function ids() {
  let n = 0;
  return () => `new-${++n}`;
}

describe('planBatches', () => {
  it('creates one batch per incoming line with its cost and date', () => {
    const plan = planBatches(
      new Map([[K1, 0]]),
      [],
      [
        line(5, { batch: { unitCost: 250n } }),
        line(3, { batch: { unitCost: 0n, receivedAt: day(20) } }),
      ],
      NOW,
      ids(),
    );
    expect(plan.created).toEqual([
      expect.objectContaining({
        id: 'new-1',
        lineIndex: 0,
        receivedAt: NOW,
        qtyReceived: 5,
        qtyRemaining: 5,
        unitCost: 250n,
      }),
      expect.objectContaining({
        id: 'new-2',
        lineIndex: 1,
        receivedAt: day(20),
        qtyReceived: 3,
        qtyRemaining: 3,
        unitCost: 0n,
      }),
    ]);
    expect(plan.shares).toEqual([
      [{ batchId: 'new-1', qty: 5, unitCost: 250n, receivedAt: NOW }],
      [{ batchId: 'new-2', qty: 3, unitCost: 0n, receivedAt: day(20) }],
    ]);
    expect(plan.consumed).toEqual([]);
    expect(plan.remaining.size).toBe(0);
  });

  it('takes the oldest batch first and spans several', () => {
    const plan = planBatches(
      new Map([[K1, 10]]),
      // Loaded in any order; FIFO is by received_at, then id.
      [
        batch('b3', day(3), 4, 300n),
        batch('b1', day(1), 2, 100n),
        batch('b2', day(2), 4, 200n),
      ],
      [line(-7)],
      NOW,
      ids(),
    );
    expect(plan.shares[0]).toEqual([
      { batchId: 'b1', qty: 2, unitCost: 100n, receivedAt: day(1) },
      { batchId: 'b2', qty: 4, unitCost: 200n, receivedAt: day(2) },
      { batchId: 'b3', qty: 1, unitCost: 300n, receivedAt: day(3) },
    ]);
    expect(plan.consumed).toEqual([
      { lineIndex: 0, batchId: 'b1', qty: 2 },
      { lineIndex: 0, batchId: 'b2', qty: 4 },
      { lineIndex: 0, batchId: 'b3', qty: 1 },
    ]);
    expect(plan.remaining).toEqual(
      new Map([
        ['b1', 0],
        ['b2', 0],
        ['b3', 3],
      ]),
    );
  });

  it('breaks a tie on received_at by id', () => {
    const plan = planBatches(
      new Map([[K1, 2]]),
      [batch('bb', day(1), 1), batch('ba', day(1), 1)],
      [line(-1)],
      NOW,
      ids(),
    );
    expect(plan.consumed).toEqual([{ lineIndex: 0, batchId: 'ba', qty: 1 }]);
  });

  it('places an incoming batch with an older date before younger ones', () => {
    const plan = planBatches(
      new Map([[K1, 3]]),
      [batch('young', day(10), 3)],
      [
        line(2, {
          type: 'transfer_in',
          batch: { unitCost: 50n, receivedAt: day(1) },
        }),
        line(-3, { type: 'transfer_out' }),
      ],
      NOW,
      ids(),
    );
    expect(plan.consumed).toEqual([
      { lineIndex: 1, batchId: 'new-1', qty: 2 },
      { lineIndex: 1, batchId: 'young', qty: 1 },
    ]);
    expect(plan.created[0]).toMatchObject({ qtyReceived: 2, qtyRemaining: 0 });
    expect(plan.remaining).toEqual(new Map([['young', 2]]));
  });

  it('consumes a batch created earlier in the same document', () => {
    const plan = planBatches(
      new Map([[K1, 0]]),
      [],
      [line(5, { batch: { unitCost: 10n } }), line(-2), line(-1)],
      NOW,
      ids(),
    );
    expect(plan.created).toEqual([
      expect.objectContaining({ id: 'new-1', qtyReceived: 5, qtyRemaining: 2 }),
    ]);
    expect(plan.consumed).toEqual([
      { lineIndex: 1, batchId: 'new-1', qty: 2 },
      { lineIndex: 2, batchId: 'new-1', qty: 1 },
    ]);
    // Only existing batches are updated; new ones are inserted final.
    expect(plan.remaining.size).toBe(0);
  });

  it('keeps keys apart', () => {
    const plan = planBatches(
      new Map([
        [K1, 1],
        [K2, 1],
      ]),
      [batch('v1', day(2), 1), batch('v2', day(1), 1, 100n, V2)],
      [line(-1)],
      NOW,
      ids(),
    );
    expect(plan.consumed).toEqual([{ lineIndex: 0, batchId: 'v1', qty: 1 }]);
  });

  it('matches keys case-insensitively', () => {
    const plan = planBatches(
      new Map([[K1, 1]]),
      [batch('b1', day(1), 1)],
      [line(-1, { locationId: L1.toUpperCase(), variantId: V1.toUpperCase() })],
      NOW,
      ids(),
    );
    expect(plan.consumed).toEqual([{ lineIndex: 0, batchId: 'b1', qty: 1 }]);
  });

  it('fails when batches do not add up to physical stock', () => {
    expect(() =>
      planBatches(
        new Map([[K1, 3]]),
        [batch('b1', day(1), 2)],
        [line(-1)],
        NOW,
        ids(),
      ),
    ).toThrow(/out of sync.*batches hold 2, stock 3/);
    expect(() =>
      planBatches(
        new Map([[K1, 0]]),
        [batch('b1', day(1), 1)],
        [line(1, { batch: { unitCost: 1n } })],
        NOW,
        ids(),
      ),
    ).toThrow(/out of sync/);
  });

  it('fails on a batch of a key that was not locked', () => {
    expect(() =>
      planBatches(
        new Map([[K1, 0]]),
        [batch('v2', day(1), 1, 1n, V2)],
        [line(1, { batch: { unitCost: 1n } })],
        NOW,
        ids(),
      ),
    ).toThrow(/unlocked key/);
  });

  it('fails when an outgoing line finds no batch left', () => {
    // Physical says 0 and so do the batches; planMovements would have
    // refused this line, so reaching here is a bug.
    expect(() =>
      planBatches(new Map([[K1, 0]]), [], [line(-1)], NOW, ids()),
    ).toThrow(/no batch left/);
  });
});
