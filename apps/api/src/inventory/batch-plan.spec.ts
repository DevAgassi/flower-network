import { describe, expect, it } from 'vitest';
import { type OpenBatch, planBatches } from './batch-plan.js';
import {
  InsufficientBatchStockException,
  stockKey,
  type StockMovementLine,
} from './stock-plan.js';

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

describe('planBatches: pinned lines', () => {
  const open = () => [
    batch('old', day(1), 4, 100n),
    batch('fresh', day(5), 6, 300n),
  ];

  function conflict(fn: () => unknown) {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(InsufficientBatchStockException);
      return (e as InsufficientBatchStockException).getResponse() as {
        code: string;
        items: unknown[];
      };
    }
    throw new Error('expected a 409');
  }

  it('takes from the named batch although an older one is open', () => {
    const plan = planBatches(
      new Map([[K1, 10]]),
      open(),
      [line(-2, { batchId: 'fresh' })],
      NOW,
      ids(),
    );
    expect(plan.consumed).toEqual([{ lineIndex: 0, batchId: 'fresh', qty: 2 }]);
    expect(plan.remaining).toEqual(new Map([['fresh', 4]]));
    expect(plan.shares[0]).toEqual([
      { batchId: 'fresh', qty: 2, unitCost: 300n, receivedAt: day(5) },
    ]);
  });

  it('drops an emptied pinned batch from the queue before FIFO lines', () => {
    const plan = planBatches(
      new Map([[K1, 10]]),
      open(),
      [line(-6, { batchId: 'fresh' }), line(-4)],
      NOW,
      ids(),
    );
    expect(plan.consumed).toEqual([
      { lineIndex: 0, batchId: 'fresh', qty: 6 },
      { lineIndex: 1, batchId: 'old', qty: 4 },
    ]);
    expect(plan.remaining).toEqual(
      new Map([
        ['fresh', 0],
        ['old', 0],
      ]),
    );
  });

  it('serves a pinned line, then a FIFO line of the same key', () => {
    const plan = planBatches(
      new Map([[K1, 10]]),
      open(),
      [line(-3, { batchId: 'fresh' }), line(-5)],
      NOW,
      ids(),
    );
    expect(plan.consumed).toEqual([
      { lineIndex: 0, batchId: 'fresh', qty: 3 },
      { lineIndex: 1, batchId: 'old', qty: 4 },
      { lineIndex: 1, batchId: 'fresh', qty: 1 },
    ]);
    expect(plan.remaining).toEqual(
      new Map([
        ['fresh', 2],
        ['old', 0],
      ]),
    );
  });

  it('answers 409 with the available pieces when the batch is short', () => {
    const body = conflict(() =>
      planBatches(
        new Map([[K1, 10]]),
        open(),
        [line(-3, { batchId: 'old' }), line(-2, { batchId: 'old' })],
        NOW,
        ids(),
      ),
    );
    expect(body.code).toBe('insufficient_batch_stock');
    expect(body.items).toEqual([
      { batchId: 'old', available: 4, requested: 5 },
    ]);
  });

  it('reports a batch of another key or a closed one as available 0', () => {
    const body = conflict(() =>
      planBatches(
        new Map([
          [K1, 10],
          [K2, 2],
        ]),
        [...open(), batch('other', day(2), 2, 50n, V2)],
        [
          line(-1, { batchId: 'other' }),
          line(-1, { batchId: 'closed' }),
          line(-9, { batchId: 'fresh' }),
        ],
        NOW,
        ids(),
      ),
    );
    expect(body.items).toEqual([
      { batchId: 'other', available: 0, requested: 1 },
      { batchId: 'closed', available: 0, requested: 1 },
      { batchId: 'fresh', available: 6, requested: 9 },
    ]);
  });

  it('fails as a caller bug when an earlier FIFO line ate the pinned batch', () => {
    // old 4, fresh 6, young 4: FIFO 9 takes old 4 and fresh 5, leaving 1
    // in fresh for a pin of 3, although the key holds enough (12 of 14).
    expect(() =>
      planBatches(
        new Map([[K1, 14]]),
        [...open(), batch('young', day(9), 4, 500n)],
        [line(-9), line(-3, { batchId: 'fresh' })],
        NOW,
        ids(),
      ),
    ).toThrow(/pass pinned lines before FIFO lines/);
  });
});

describe('planBatches: fromLine', () => {
  const tin = (qty: number, unitCost: bigint, receivedAt: Date) =>
    line(qty, { type: 'transfer_in', batch: { unitCost, receivedAt } });
  const loss = (qty: number, fromLine: number) =>
    line(-qty, { type: 'transfer_loss', fromLine });

  it('takes from the batch an earlier line created, not the older own stock', () => {
    const plan = planBatches(
      new Map([[K1, 3]]),
      [batch('own', day(1), 3, 50n)],
      [tin(4, 300n, day(5)), tin(6, 320n, day(6)), loss(2, 0)],
      NOW,
      ids(),
    );
    expect(plan.consumed).toEqual([{ lineIndex: 2, batchId: 'new-1', qty: 2 }]);
    expect(plan.shares[2]).toEqual([
      { batchId: 'new-1', qty: 2, unitCost: 300n, receivedAt: day(5) },
    ]);
    expect(plan.created.map((b) => [b.id, b.qtyRemaining])).toEqual([
      ['new-1', 2],
      ['new-2', 6],
    ]);
    expect(plan.remaining.size).toBe(0);
  });

  it('can empty the created batch', () => {
    const plan = planBatches(
      new Map([[K1, 0]]),
      [],
      [tin(4, 300n, day(5)), loss(4, 0)],
      NOW,
      ids(),
    );
    expect(plan.created).toEqual([
      expect.objectContaining({ id: 'new-1', qtyReceived: 4, qtyRemaining: 0 }),
    ]);
  });

  it('fails as a caller bug when the created batch holds too few pieces', () => {
    expect(() =>
      planBatches(
        new Map([[K1, 0]]),
        [],
        [tin(2, 300n, day(5)), loss(3, 0)],
        NOW,
        ids(),
      ),
    ).toThrow(/holds too few pieces/);
  });
});

describe('planBatches: costOfLines', () => {
  const V3 = '0190b000-0000-7000-8000-00000000000c';
  const take = (qty: number, variantId = V1) =>
    line(-qty, { variantId, type: 'assembly_consume' });
  const make = (qty: number, costOfLines: number[]) =>
    line(qty, {
      variantId: V3,
      type: 'assembly_produce',
      batch: { costOfLines },
    });

  function costOf(batches: OpenBatch[], lines: StockMovementLine[]) {
    const stock = new Map<string, number>([
      [stockKey({ locationId: L1, variantId: V3 }), 0],
    ]);
    for (const b of batches) {
      const key = stockKey(b);
      stock.set(key, (stock.get(key) ?? 0) + b.qtyRemaining);
    }
    const plan = planBatches(stock, batches, lines, NOW, ids());
    return plan.created[0].unitCost;
  }

  it('takes the cost from the shares of several batches and lines', () => {
    // 2 x 100 + 1 x 300 from V1, 3 x 50 from V2: 650 / 2 = 325
    const cost = costOf(
      [
        batch('a', day(1), 2, 100n),
        batch('b', day(2), 5, 300n),
        batch('c', day(1), 9, 50n, V2),
      ],
      [take(3), take(3, V2), make(2, [0, 1])],
    );
    expect(cost).toBe(325n);
  });

  it.each([
    [49995n, 2, 24998n],
    [49994n, 2, 24997n],
    [10n, 3, 3n],
    [11n, 3, 4n],
  ])(
    'rounds half up: total %s over %s pieces is %s',
    (total, qty, expected) => {
      const cost = costOf(
        [batch('a', day(1), 1, total)],
        [take(1), make(qty, [0])],
      );
      expect(cost).toBe(expected);
    },
  );

  it('gives a zero cost for zero-cost shares', () => {
    const cost = costOf([batch('a', day(1), 5, 0n)], [take(5), make(3, [0])]);
    expect(cost).toBe(0n);
  });
});
