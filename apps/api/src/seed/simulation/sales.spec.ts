import { describe, expect, it } from 'vitest';
import { Random } from '../random.js';
import {
  drawQuantity,
  meanQuantity,
  meanQuantityCapped,
  planPriceChange,
  planSale,
  QUANTITY_TABLES,
} from './sales.js';

const sellable = {
  prices: new Map<string, bigint>([
    ['rose', 100n],
    ['tulip', 80n],
    ['kit', 900n],
  ]),
  kitIds: new Set(['kit']),
};

describe('planSale', () => {
  it('plans distinct sellable lines within the stock and lowers the stock', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const stock = new Map([
        ['rose', 2],
        ['tulip', 5],
        ['kit', 1],
        ['hidden', 9],
      ]);
      const before = new Map(stock);
      const sale = planSale(
        stock,
        sellable,
        () => 1,
        () => 'flowers',
        new Random(seed),
      )!;
      const ids = sale.lines.map((l) => l.variantId);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).not.toContain('hidden');
      expect(sale.lines.length).toBeLessThanOrEqual(3);
      for (const l of sale.lines) {
        expect(l.qty).toBeGreaterThanOrEqual(1);
        expect(l.qty).toBeLessThanOrEqual(
          Math.min(15, before.get(l.variantId)!),
        );
        const inBouquets = sale.bouquets
          .flatMap((b) => b.components)
          .filter((c) => c.variantId === l.variantId)
          .reduce((sum, c) => sum + c.qty, 0);
        expect(stock.get(l.variantId)).toBe(
          before.get(l.variantId)! - l.qty - inBouquets,
        );
      }
    }
  });

  it('plans custom bouquets from flowers and packaging within the stock', () => {
    const bouquetSellable = {
      prices: new Map<string, bigint>([
        ['rose', 100n],
        ['tulip', 80n],
        ['box', 50n],
      ]),
      kitIds: new Set<string>(),
    };
    const group = (id: string) => (id === 'box' ? 'packaging' : 'flowers');
    let withBouquet = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const stock = new Map([
        ['rose', 40],
        ['tulip', 40],
        ['box', 10],
      ]);
      const before = new Map(stock);
      const sale = planSale(
        stock,
        bouquetSellable,
        () => 1,
        group,
        new Random(seed),
      )!;
      const used = new Map<string, number>();
      for (const l of sale.lines) used.set(l.variantId, l.qty);
      for (const b of sale.bouquets) {
        withBouquet++;
        expect(b.qty).toBe(1);
        const ids = b.components.map((c) => c.variantId);
        expect(new Set(ids).size).toBe(ids.length);
        const flowers = b.components.filter(
          (c) => group(c.variantId) === 'flowers',
        );
        expect(flowers.length).toBeGreaterThanOrEqual(1);
        expect(flowers.length).toBeLessThanOrEqual(3);
        for (const c of flowers) {
          expect(c.qty).toBeGreaterThanOrEqual(3);
          expect(c.qty).toBeLessThanOrEqual(11);
        }
        const box = b.components.filter((c) => c.variantId === 'box');
        expect(box.every((c) => c.qty === 1)).toBe(true);
        for (const c of b.components) {
          used.set(c.variantId, (used.get(c.variantId) ?? 0) + c.qty);
        }
      }
      for (const [id, qty] of used) {
        expect(stock.get(id)).toBe(before.get(id)! - qty);
      }
    }
    // About 1 in 8, so some but far from all.
    expect(withBouquet).toBeGreaterThan(10);
    expect(withBouquet).toBeLessThan(120);
  });

  it('changes the price of every sixth sale, the four kinds in turn', () => {
    const sale = {
      lines: [{ variantId: 'rose', qty: 3 }],
      bouquets: [
        { name: 'B', qty: 1, components: [{ variantId: 'rose', qty: 3 }] },
      ],
    };
    const plan = (turn: number) =>
      planPriceChange(sale, turn, new Random(turn));
    const kinds = [0, 6, 12, 18].map((turn) => {
      const p = plan(turn);
      return [
        p.lines?.[0]?.discount?.percent,
        p.discount?.percent,
        p.couponCode,
      ];
    });
    expect(kinds).toEqual([
      [50, undefined, undefined],
      [undefined, 5, undefined],
      [undefined, undefined, 'SPRING10'],
      [undefined, 20, undefined],
    ]);
    const plain = [1, 2, 3, 4, 5].map(plan);
    expect(
      plain.every(
        (p) => !p.discount && !p.couponCode && !p.lines![0]!.discount,
      ),
    ).toBe(true);
    const fees = Array.from(
      { length: 50 },
      (_, i) => plan(i).bouquets![0]!.fee,
    );
    expect(fees.filter(Boolean).length).toBeGreaterThan(25);
    expect(fees.filter((f) => !f).length).toBeGreaterThan(0);
    expect(sale.bouquets[0]).not.toHaveProperty('fee');
  });

  it('plans nothing when no sellable variant is on the shelf', () => {
    const stock = new Map([
      ['rose', 0],
      ['hidden', 4],
    ]);
    expect(
      planSale(
        stock,
        sellable,
        () => 1,
        () => 'flowers',
        new Random(1),
      ),
    ).toBeNull();
  });
});

describe('quantity per line', () => {
  it('draws only values of the group table', () => {
    const random = new Random(7);
    for (const group of Object.keys(
      QUANTITY_TABLES,
    ) as (keyof typeof QUANTITY_TABLES)[]) {
      const allowed = QUANTITY_TABLES[group].map(([q]) => q);
      for (let i = 0; i < 200; i++) {
        expect(allowed).toContain(drawQuantity(group, 99, random));
      }
    }
  });

  it('caps the quantity by what the shelf holds', () => {
    const random = new Random(3);
    for (let i = 0; i < 100; i++) {
      expect(drawQuantity('flowers', 2, random)).toBeLessThanOrEqual(2);
    }
  });

  it('has the documented means', () => {
    expect(meanQuantity('flowers')).toBeCloseTo(4.7, 1);
    expect(meanQuantity('greenery')).toBe(2);
    expect(meanQuantity('gifts')).toBe(1.5);
    expect(meanQuantity('kit')).toBeCloseTo(1.2);
  });

  it('draws the mean over many tickets', () => {
    const random = new Random(11);
    let sum = 0;
    const n = 20_000;
    for (let i = 0; i < n; i++) sum += drawQuantity('flowers', 99, random);
    expect(sum / n).toBeCloseTo(meanQuantity('flowers'), 0);
  });
});

describe('meanQuantityCapped', () => {
  it('is 1 at cap 1 and the plain mean for a large cap', () => {
    expect(meanQuantityCapped('flowers', 1)).toBe(1);
    expect(meanQuantityCapped('flowers', 99)).toBeCloseTo(
      meanQuantity('flowers'),
    );
  });

  it('computes E[min(Q, cap)] from the table', () => {
    // greenery 1,2,3 uniform, cap 2: (1 + 2 + 2) / 3
    expect(meanQuantityCapped('greenery', 2)).toBeCloseTo(5 / 3);
    // kit 80/20, cap 1
    expect(meanQuantityCapped('kit', 1)).toBe(1);
  });
});
