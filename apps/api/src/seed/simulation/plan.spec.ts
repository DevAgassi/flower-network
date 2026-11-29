import { Random } from '../random.js';
import {
  planCount,
  planLosses,
  planReceipt,
  planTransfers,
  planWilting,
} from './plan.js';

const DAY = 86_400_000;

describe('planReceipt', () => {
  const variants = [
    { id: 'rose', group: 'flowers', baseCost: 5000n },
    { id: 'fern', group: 'greenery', baseCost: 2000n },
    { id: 'card', group: 'gifts', baseCost: 6000n },
  ];

  it('orders the missing quantity rounded up to packs', () => {
    const lines = planReceipt(
      variants,
      new Map([['rose', 3]]),
      new Map([
        ['rose', 25],
        ['fern', 7],
        ['card', 4],
      ]),
      new Random(1),
    );
    expect(lines.map((l) => [l.variantId, l.qty])).toEqual([
      ['rose', 30],
      ['fern', 10],
      ['card', 4],
    ]);
  });

  it('skips variants at or above target', () => {
    const lines = planReceipt(
      variants,
      new Map([['rose', 25]]),
      new Map([['rose', 25]]),
      new Random(1),
    );
    expect(lines).toEqual([]);
  });

  it('keeps the unit cost within the jitter, in whole kopecks', () => {
    const random = new Random(2);
    for (let i = 0; i < 200; i++) {
      const [line] = planReceipt(
        variants.slice(0, 1),
        new Map(),
        new Map([['rose', 10]]),
        random,
      );
      expect(line.unitCost).toBeGreaterThanOrEqual(4500n);
      expect(line.unitCost).toBeLessThanOrEqual(5750n);
    }
  });

  it('is deterministic and handles no input', () => {
    const run = () =>
      planReceipt(variants, new Map(), new Map([['rose', 10]]), new Random(3));
    expect(run()).toEqual(run());
    expect(planReceipt([], new Map(), new Map(), new Random(3))).toEqual([]);
  });
});

describe('planTransfers', () => {
  const stores = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const target = new Map([
    ['a', new Map([['x', 10]])],
    ['b', new Map([['x', 10]])],
    ['c', new Map([['x', 10]])],
  ]);

  it('never ships more than the warehouse has, across stores', () => {
    const plans = planTransfers(
      stores,
      new Map([['x', 15]]),
      new Map(),
      target,
      0,
    );
    const total = plans.flatMap((p) => p.lines).reduce((s, l) => s + l.qty, 0);
    expect(total).toBe(15);
    expect(plans.map((p) => p.storeId)).toEqual(['a', 'b']);
  });

  it('sends only what a store is missing', () => {
    const [plan] = planTransfers(
      [{ id: 'a' }],
      new Map([['x', 100]]),
      new Map([['a', new Map([['x', 7]])]]),
      target,
      0,
    );
    expect(plan.lines).toEqual([{ variantId: 'x', qty: 3 }]);
  });

  it('rotates the order of stores with the day', () => {
    const first = (day: number) =>
      planTransfers(stores, new Map([['x', 10]]), new Map(), target, day)[0]
        .storeId;
    expect([first(0), first(1), first(2), first(3)]).toEqual([
      'a',
      'b',
      'c',
      'a',
    ]);
  });

  it('does not change its inputs and handles empty input', () => {
    const available = new Map([['x', 5]]);
    planTransfers(stores, available, new Map(), target, 0);
    expect(available.get('x')).toBe(5);
    expect(planTransfers([], available, new Map(), target, 0)).toEqual([]);
    expect(planTransfers(stores, new Map(), new Map(), target, 0)).toEqual([]);
  });

  it('skips stores at or above target', () => {
    expect(
      planTransfers(
        [{ id: 'a' }],
        new Map([['x', 100]]),
        new Map([['a', new Map([['x', 12]])]]),
        target,
        0,
      ),
    ).toEqual([]);
  });
});

describe('planLosses', () => {
  const lines = [
    { variantId: 'a', qty: 5 },
    { variantId: 'b', qty: 1 },
    { variantId: 'c', qty: 8 },
  ];

  it('loses nothing with probability 0 and 1-2 lines with probability 1', () => {
    expect(
      planLosses(lines, new Random(1), 0).map((l) => l.qtyReceived),
    ).toEqual([5, 1, 8]);
    for (let seed = 0; seed < 50; seed++) {
      const received = planLosses(lines, new Random(seed), 1);
      const lost = received.filter((r, i) => r.qtyReceived < lines[i].qty);
      expect(lost.length).toBeGreaterThanOrEqual(1);
      expect(lost.length).toBeLessThanOrEqual(2);
      for (const [i, r] of received.entries()) {
        expect(r.qtyReceived).toBeGreaterThanOrEqual(0);
        expect(r.qtyReceived).toBeGreaterThanOrEqual(lines[i].qty - 3);
        expect(r.qtyReceived).toBeLessThanOrEqual(lines[i].qty);
      }
    }
  });

  it('is deterministic and handles no lines', () => {
    expect(planLosses(lines, new Random(4), 1)).toEqual(
      planLosses(lines, new Random(4), 1),
    );
    expect(planLosses([], new Random(4), 1)).toEqual([]);
  });
});

describe('planWilting', () => {
  const at = new Date('2026-03-10T20:00:00Z');
  const batch = (id: string, variantId: string, ageDays: number, qty = 4) => ({
    id,
    variantId,
    receivedAt: new Date(at.getTime() - ageDays * DAY),
    qtyRemaining: qty,
  });
  const shelf = (id: string) => (id === 'rose' ? 7 : null);

  it('writes off perishable batches at their shelf life, whole and pinned', () => {
    const lines = planWilting(
      [
        batch('old', 'rose', 7),
        batch('young', 'rose', 6),
        batch('card', 'card', 90),
      ],
      shelf,
      at,
    );
    expect(lines).toEqual([
      { variantId: 'rose', qty: 4, batchId: 'old', reason: 'wilted' },
    ]);
  });

  it('ignores empty batches and handles no input', () => {
    expect(planWilting([batch('x', 'rose', 30, 0)], shelf, at)).toEqual([]);
    expect(planWilting([], shelf, at)).toEqual([]);
  });
});

describe('planCount', () => {
  const stock = Array.from({ length: 200 }, (_, i) => ({
    variantId: `v${String(i).padStart(3, '0')}`,
    physicalQty: i % 10 === 0 ? 0 : (i % 7) + 1,
  }));
  const expectedOf = new Map(stock.map((s) => [s.variantId, s.physicalQty]));

  it('counts a unique sample of variants in stock, never negative', () => {
    const lines = planCount(stock, new Random(5), 60);
    expect(lines).toHaveLength(60);
    expect(new Set(lines.map((l) => l.variantId)).size).toBe(60);
    for (const line of lines) {
      const expected = expectedOf.get(line.variantId) ?? 0;
      expect(expected).toBeGreaterThan(0);
      expect(line.countedQty).toBeGreaterThanOrEqual(0);
      expect(line.countedQty - expected).toBeGreaterThanOrEqual(-3);
      expect(line.countedQty - expected).toBeLessThanOrEqual(2);
      expect(line.reason !== undefined).toBe(line.countedQty !== expected);
    }
  });

  it('mostly matches, with some differences over many lines', () => {
    const many = Array.from({ length: 2000 }, (_, i) => ({
      variantId: `m${i}`,
      physicalQty: 5,
    }));
    const lines = planCount(many, new Random(6), 2000);
    const differing = lines.filter((l) => l.countedQty !== 5).length;
    expect(differing).toBeGreaterThan(0);
    expect(differing).toBeLessThan(lines.length / 2);
  });

  it('is deterministic regardless of input order, and handles empty input', () => {
    const a = planCount(stock, new Random(7), 20);
    const b = planCount([...stock].reverse(), new Random(7), 20);
    expect(a).toEqual(b);
    expect(planCount([], new Random(7), 20)).toEqual([]);
    expect(
      planCount([{ variantId: 'z', physicalQty: 0 }], new Random(7), 20),
    ).toEqual([]);
  });
});
