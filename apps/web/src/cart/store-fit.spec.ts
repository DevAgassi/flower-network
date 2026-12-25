import { describe, expect, it } from 'vitest';
import { closestStore, storeFits, storesWith } from './store-fit';

const line = (variantId: string, qty: number, gone = false) => ({
  variantId,
  qty,
  issues: gone ? (['not_available'] as const).slice() : [],
});
const stores = [
  { id: 'a', name: 'A' },
  { id: 'b', name: 'B' },
  { id: 'c', name: 'C' },
];
const lines = [line('rose', 2), line('card', 1), line('old', 1, true)];

describe('storeFits', () => {
  it('names what a store lacks and skips a line that is not sold', () => {
    const fits = storeFits(lines, stores, {
      a: { rose: 1, card: 5 },
      b: { rose: 2, card: 1 },
    });
    expect(fits.map((fit) => fit.missing)).toEqual([
      ['rose'],
      [],
      ['rose', 'card'],
    ]);
  });
});

describe('storesWith', () => {
  const fits = storeFits(lines, stores, {
    a: { card: 1 },
    b: { rose: 2 },
    c: { rose: 9, card: 9 },
  });

  it('puts the store with the whole cart first, without the current one', () => {
    expect(storesWith(fits, 'rose', 'a').map((fit) => fit.id)).toEqual([
      'c',
      'b',
    ]);
    expect(storesWith(fits, 'rose', 'c').map((fit) => fit.id)).toEqual(['b']);
  });
});

describe('closestStore', () => {
  const closest = (stock: Parameters<typeof storeFits>[2]) =>
    closestStore(storeFits(lines, stores, stock), 2)?.id ?? null;

  it('is the store that lacks the least', () => {
    expect(closest({ b: { rose: 2 } })).toBe('b');
  });

  it('is nothing when a store has everything or nobody has anything', () => {
    expect(closest({ b: { rose: 2 }, c: { rose: 2, card: 1 } })).toBeNull();
    expect(closest({})).toBeNull();
  });
});
