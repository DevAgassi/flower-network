import { describe, expect, it } from 'vitest';
import {
  parseBouquets,
  summarizeComponents,
  totalBouquets,
} from './assemblies';

describe('parseBouquets', () => {
  it('accepts whole numbers from 1 to 1000', () => {
    expect(parseBouquets('1')).toBe(1);
    expect(parseBouquets(' 4 ')).toBe(4);
    expect(parseBouquets('1000')).toBe(1000);
  });

  it.each(['', '0', '-1', '1.5', 'x', '1001', '00004'])(
    'rejects %j',
    (text) => {
      expect(parseBouquets(text)).toBeNull();
    },
  );
});

describe('summarizeComponents', () => {
  const part = (variantId: string, qty: number) => ({
    variantId,
    sku: variantId.toUpperCase(),
    productName: `Name ${variantId}`,
    qty,
  });

  it('sums a component shared by several kits, in order of first appearance', () => {
    expect(
      summarizeComponents([
        { components: [part('rose', 60), part('wrap', 4)] },
        { components: [part('fern', 10), part('rose', 15)] },
      ]),
    ).toEqual([part('rose', 75), part('wrap', 4), part('fern', 10)]);
  });

  it('is empty without components', () => {
    expect(summarizeComponents([])).toEqual([]);
    expect(summarizeComponents([{ components: [] }])).toEqual([]);
  });

  it('does not change its input', () => {
    const items = [
      { components: [part('rose', 1)] },
      { components: [part('rose', 2)] },
    ];
    summarizeComponents(items);
    expect(items[0].components[0].qty).toBe(1);
  });
});

describe('totalBouquets', () => {
  it('sums the bouquets of the lines', () => {
    expect(totalBouquets([{ qty: 4 }, { qty: 6 }])).toBe(10);
  });
});
