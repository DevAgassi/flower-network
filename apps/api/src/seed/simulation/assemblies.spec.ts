import { describe, expect, it } from 'vitest';
import { planAssembly } from './assemblies.js';

const kits = [
  { id: 'k1', components: [{ variantId: 'rose', qty: 5 }] },
  {
    id: 'k2',
    components: [
      { variantId: 'rose', qty: 3 },
      { variantId: 'wrap', qty: 1 },
    ],
  },
];

describe('planAssembly', () => {
  it('assembles target minus shelf, counting shared components once', () => {
    const items = planAssembly(
      kits,
      new Map([
        ['k1', 3],
        ['k2', 2],
      ]),
      new Map([
        ['k1', 1],
        ['rose', 12],
        ['wrap', 9],
      ]),
    );
    // k1: missing 2, needs 10 roses -> 2; k2: missing 2, 2 roses left -> 0.
    expect(items).toEqual([{ variantId: 'k1', qty: 2 }]);
  });

  it('skips kits at or above target and limits by components', () => {
    const items = planAssembly(
      kits,
      new Map([
        ['k1', 1],
        ['k2', 4],
      ]),
      new Map([
        ['k1', 1],
        ['rose', 7],
        ['wrap', 5],
      ]),
    );
    expect(items).toEqual([{ variantId: 'k2', qty: 2 }]);
  });

  it('plans nothing without components', () => {
    expect(planAssembly(kits, new Map([['k1', 2]]), new Map())).toEqual([]);
  });
});
