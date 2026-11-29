import { describe, expect, it, vi } from 'vitest';
import type { CatalogService } from '../catalog/catalog.service.js';
import type { Transaction } from '../database/database.module.js';
import { PriceCalculator } from './price-calculator.service.js';

const setup = (prices: Record<string, bigint>) => {
  const sellingPrices = vi.fn(
    async (ids: readonly string[]) =>
      new Map(
        ids
          .filter((id) => id in prices)
          .map((id) => [id, prices[id]!] as const),
      ),
  );
  const calculator = new PriceCalculator({
    sellingPrices,
  } as unknown as CatalogService);
  return { calculator, sellingPrices };
};

describe('PriceCalculator.quote', () => {
  it('prices lines from the catalog in the given transaction', async () => {
    const { calculator, sellingPrices } = setup({ rose: 12_000n, wrap: 500n });
    const tx = {} as Transaction;
    const q = await calculator.quote(
      {
        lines: [
          { key: 'i1', variantId: 'rose', qty: 3 },
          { key: 'i2', variantId: 'wrap', qty: 1 },
        ],
        adjustments: [
          {
            source: 'shipping',
            sourceId: null,
            label: 'Courier',
            target: { kind: 'shipment' },
            amount: 15_000n,
          },
        ],
      },
      tx,
    );
    expect(sellingPrices).toHaveBeenCalledWith(['rose', 'wrap'], tx);
    expect(q.lines.map((l) => [l.key, l.unitPrice, l.total])).toEqual([
      ['i1', 12_000n, 36_000n],
      ['i2', 500n, 500n],
    ]);
    expect(q.itemTotal).toBe(36_500n);
    expect(q.total).toBe(51_500n);
    expect(q.unpriced).toEqual([]);
  });

  it('reports lines without a price and leaves them out of the totals', async () => {
    const { calculator } = setup({ rose: 12_000n });
    const q = await calculator.quote({
      lines: [
        { key: 'i1', variantId: 'gone', qty: 1 },
        { key: 'i2', variantId: 'rose', qty: 1 },
      ],
    });
    expect(q.unpriced).toEqual(['i1']);
    expect(q.lines.map((l) => l.key)).toEqual(['i2']);
    expect(q.total).toBe(12_000n);
  });

  it('throws when an adjustment targets an unpriced line', async () => {
    const { calculator } = setup({});
    await expect(
      calculator.quote({
        lines: [{ key: 'i1', variantId: 'gone', qty: 1 }],
        adjustments: [
          {
            source: 'promotion',
            sourceId: 'p',
            label: 'Promo',
            target: { kind: 'line', lineKey: 'i1' },
            amount: -1n,
          },
        ],
      }),
    ).rejects.toThrow(/unknown line i1/);
  });
});

describe('PriceCalculator.calculate', () => {
  it('computes totals of already priced lines without reading the catalog', () => {
    const { calculator, sellingPrices } = setup({});
    const r = calculator.calculate([
      { key: 'i1', variantId: 'rose', qty: 2, unitPrice: 1_000n },
    ]);
    expect(r.total).toBe(2_000n);
    expect(sellingPrices).not.toHaveBeenCalled();
  });
});
