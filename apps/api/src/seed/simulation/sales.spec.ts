import { describe, expect, it } from 'vitest';
import { Random } from '../random.js';
import {
  drawQuantity,
  meanQuantity,
  meanQuantityCapped,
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
        expect(stock.get(l.variantId)).toBe(before.get(l.variantId)! - l.qty);
      }
    }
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
