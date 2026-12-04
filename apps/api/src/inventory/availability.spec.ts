import { describe, expect, it } from 'vitest';
import {
  type AvailabilityRecipe,
  computeAvailability,
  type StockByLocation,
  selectAvailableVariantIds,
} from './availability.js';

const L1 = 'loc-1';
const L2 = 'loc-2';
const PLAIN = 'plain';
const STOCKED = 'stocked';
const KIT = 'kit';
const EMPTY_KIT = 'empty-kit';
const ROSE = 'rose';
const WRAP = 'wrap';

const recipes = new Map<string, AvailabilityRecipe>([
  [PLAIN, { kitType: 'none', components: [] }],
  [STOCKED, { kitType: 'stocked', components: [{ variantId: ROSE, qty: 1 }] }],
  [
    KIT,
    {
      kitType: 'made_to_order',
      components: [
        { variantId: ROSE, qty: 3 },
        { variantId: WRAP, qty: 1 },
      ],
    },
  ],
  [EMPTY_KIT, { kitType: 'made_to_order', components: [] }],
  [ROSE, { kitType: 'none', components: [] }],
  [WRAP, { kitType: 'none', components: [] }],
]);

const row = (physicalQty: number, reservedQty = 0) => ({
  physicalQty,
  reservedQty,
});

const stock: StockByLocation = new Map([
  [
    L1,
    new Map([
      [PLAIN, row(5, 2)],
      [STOCKED, row(4)],
      [KIT, row(100)],
      [EMPTY_KIT, row(100)],
      [ROSE, row(10, 1)],
      [WRAP, row(4)],
    ]),
  ],
  [
    L2,
    new Map([
      [PLAIN, row(1, 3)],
      [ROSE, row(20)],
    ]),
  ],
]);

const run = (ids: string[]) =>
  computeAvailability(ids, [L1, L2], recipes, stock);

describe('computeAvailability', () => {
  it('none and stocked: physical minus reserved', () => {
    const r = run([PLAIN, STOCKED]);
    expect(r.get(PLAIN)?.get(L1)).toBe(3);
    expect(r.get(STOCKED)?.get(L1)).toBe(4);
  });

  it('never goes below 0 when reserved exceeds physical', () => {
    expect(run([PLAIN]).get(PLAIN)?.get(L2)).toBe(0);
  });

  it('made_to_order: minimum over components, own stock ignored', () => {
    // roses: floor(9 / 3) = 3, wrap: floor(4 / 1) = 4
    expect(run([KIT]).get(KIT)?.get(L1)).toBe(3);
  });

  it('made_to_order: a missing component row makes it 0', () => {
    // L2 has roses but no wrap row
    expect(run([KIT]).get(KIT)?.get(L2)).toBe(0);
  });

  it('made_to_order without components is 0', () => {
    expect(run([EMPTY_KIT]).get(EMPTY_KIT)?.get(L1)).toBe(0);
  });

  it('a missing stock row is 0 and unknown ids are 0', () => {
    const r = run([STOCKED, 'unknown']);
    expect(r.get(STOCKED)?.get(L2)).toBe(0);
    expect(r.get('unknown')?.get(L1)).toBe(0);
  });

  it('answers every requested pair', () => {
    const r = run([PLAIN, KIT]);
    expect([...r.keys()]).toEqual([PLAIN, KIT]);
    expect([...(r.get(KIT)?.keys() ?? [])]).toEqual([L1, L2]);
  });
});

describe('selectAvailableVariantIds', () => {
  const pick = (loc: string, kitIds: string[]) =>
    selectAvailableVariantIds(
      loc,
      stock.get(loc) ?? new Map(),
      recipes,
      kitIds,
    );

  it('lists shelf variants with free pieces and kits the components cover', () => {
    // PLAIN 3, STOCKED 4, ROSE 9, WRAP 4, KIT 3 (own row ignored in the shelf part)
    expect(pick(L1, [KIT, EMPTY_KIT]).sort()).toEqual(
      [PLAIN, STOCKED, ROSE, WRAP, KIT].sort(),
    );
  });

  it('skips sold out and over-reserved rows', () => {
    expect(pick(L2, [])).toEqual([ROSE]);
  });

  it('ignores a made_to_order kit own shelf row', () => {
    expect(pick(L1, [])).not.toContain(KIT);
  });

  it('skips a kit whose components do not cover one piece', () => {
    expect(pick(L2, [KIT])).toEqual([ROSE]);
  });

  it('an empty store has nothing', () => {
    expect(pick('empty', [KIT])).toEqual([]);
  });
});
