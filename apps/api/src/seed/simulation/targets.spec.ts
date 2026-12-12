import { describe, expect, it } from 'vitest';
import type { SeedProfile } from '../profiles.js';
import { Random } from '../random.js';
import type { MasterData, StockableVariant } from '../seed-types.js';
import { KIT_COVER_DAYS, kitTypesPerStore, totalKitDaily } from './demand.js';
import { kitShelfLifeLookup } from './write-offs.js';
import {
  buildTargets,
  kitTarget,
  STORE_COVER_DAYS,
  storeLevel,
} from './targets.js';

const variant = (
  id: string,
  perishable: boolean,
  popularity = 1,
): StockableVariant => ({
  id,
  sku: id,
  group: 'flowers',
  baseCost: 100n,
  perishable,
  shelfLifeDays: perishable ? 5 : null,
  popularity,
});

const variants = [
  variant('rose', true, 3),
  variant('tulip', true, 1),
  variant('vase', false, 2),
  variant('stem', true, 1),
  variant('hidden', true, 3),
  variant('comp', true, 0.1),
];
const master = {
  stores: [
    { id: 's1', name: 'S1', warehouseId: 'w1', florists: [] },
    { id: 's2', name: 'S2', warehouseId: 'w1', florists: [] },
  ],
  warehouses: [{ id: 'w1', name: 'W1', storeIds: ['s1', 's2'] }],
  variants,
} as unknown as MasterData;
const profile = {
  storeAssortment: { min: 3, max: 3 },
  salesPerStoreDay: { min: 10, max: 10 },
  onlineOrdersPerStoreDay: { min: 0, max: 0 },
} as SeedProfile;
// 'hidden' has no price; 'comp' is not sellable but a kit component.
const sellable = {
  prices: new Map<string, bigint>([
    ['rose', 1n],
    ['tulip', 1n],
    ['vase', 1n],
    ['stem', 1n],
    ['kit', 1n],
  ]),
  kitIds: new Set(['kit']),
};
const kits = [{ id: 'kit', components: [{ variantId: 'comp', qty: 3 }] }];
// shelf life 5 days: a perishable needs at least 0.2 pieces a day to be kept.

describe('buildTargets', () => {
  const targets = buildTargets(master, profile, new Random(1), sellable, kits);

  it('never carries a variant that is neither sellable nor a component', () => {
    for (const levels of targets.storeTargets.values()) {
      expect(levels.has('hidden')).toBe(false);
    }
  });

  it('always carries the components of the stocked kits', () => {
    for (const levels of targets.storeTargets.values()) {
      expect(levels.has('comp')).toBe(true);
      expect(levels.size).toBe(3);
    }
  });

  it('sets perishable levels from demand, at least 1, others 2-8', () => {
    for (const levels of targets.storeTargets.values()) {
      for (const [id, level] of levels) {
        expect(level).toBeGreaterThanOrEqual(1);
        if (id === 'vase') {
          expect(level).toBeGreaterThanOrEqual(2);
          expect(level).toBeLessThanOrEqual(8);
        }
      }
    }
  });

  it('keeps a component level at least the kit target times its recipe', () => {
    const target = kitTarget(kits.length, profile);
    for (const [storeId, levels] of targets.storeTargets) {
      expect(levels.get('comp')!).toBeGreaterThanOrEqual(3 * target);
      expect(targets.kitTargets.get(storeId)!.get('kit')).toBe(target);
    }
  });

  it('drops perishable picks that would wilt before selling', () => {
    const slow = variant('slow', true, 0.001);
    const crowd = Array.from({ length: 40 }, (_, i) =>
      variant(`f${i}`, true, 3),
    );
    const m = { ...master, variants: [...crowd, slow] } as MasterData;
    const prices = new Map(m.variants.map((v) => [v.id, 1n]));
    const t = buildTargets(
      m,
      { ...profile, storeAssortment: { min: 41, max: 41 } } as SeedProfile,
      new Random(2),
      { prices, kitIds: new Set() },
      [],
    );
    for (const levels of t.storeTargets.values()) {
      expect(levels.has('slow')).toBe(false);
      expect(levels.has('f0')).toBe(true);
    }
  });

  it('keeps warehouses at 1.5 times the sum of their stores', () => {
    for (const [id, level] of targets.warehouseTargets.get('w1')!) {
      const sum = [...targets.storeTargets.values()].reduce(
        (acc, levels) => acc + (levels.get(id) ?? 0),
        0,
      );
      expect(level).toBe(Math.ceil(sum * 1.5));
    }
  });

  it('adds two weeks of store demand for durable groups at the warehouse', () => {
    const ribbon = { ...variant('ribbon', false, 2), group: 'packaging' };
    const m = { ...master, variants: [...variants, ribbon] } as MasterData;
    const t = buildTargets(
      m,
      profile,
      new Random(1),
      {
        prices: new Map([...sellable.prices, ['ribbon', 1n]]),
        kitIds: sellable.kitIds,
      },
      [{ id: 'kit', components: [{ variantId: 'ribbon', qty: 1 }] }],
    );
    const sum = [...t.storeTargets.values()].reduce(
      (acc, levels) => acc + (levels.get('ribbon') ?? 0),
      0,
    );
    expect(sum).toBeGreaterThan(0);
    expect(t.warehouseTargets.get('w1')!.get('ribbon')!).toBeGreaterThan(
      Math.ceil(sum * 1.5),
    );
  });
});

describe('online demand', () => {
  const online = {
    ...profile,
    onlineOrdersPerStoreDay: { min: 4, max: 4 },
  } as SeedProfile;

  it('raises store levels and bouquet targets above the counter-only ones', () => {
    const base = buildTargets(master, profile, new Random(1), sellable, kits);
    const more = buildTargets(master, online, new Random(1), sellable, kits);
    const sum = (t: typeof base) =>
      [...t.storeTargets.values()].reduce(
        (acc, levels) => acc + [...levels.values()].reduce((a, v) => a + v, 0),
        0,
      );
    expect(sum(more)).toBeGreaterThan(sum(base));
    expect(kitTarget(1, online)).toBeGreaterThanOrEqual(kitTarget(1, profile));
  });
});

describe('component floor', () => {
  it('sums the recipe quantities of all kits sharing a component', () => {
    const two = [
      { id: 'kit', components: [{ variantId: 'comp', qty: 3 }] },
      { id: 'kit2', components: [{ variantId: 'comp', qty: 2 }] },
    ];
    const t = buildTargets(
      master,
      profile,
      new Random(1),
      {
        prices: new Map([...sellable.prices, ['kit2', 1n]]),
        kitIds: new Set(['kit', 'kit2']),
      },
      two,
    );
    const target = kitTarget(2, profile);
    for (const levels of t.storeTargets.values()) {
      expect(levels.get('comp')!).toBeGreaterThanOrEqual(5 * target);
    }
  });
});

describe('kit subset per store', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({
    id: `kit${i}`,
    components: [{ variantId: `c${i}`, qty: 2 }],
  }));
  const comps = many.map((k) => variant(k.components[0].variantId, true, 1));
  const m = {
    ...master,
    variants: [...variants, ...comps],
  } as MasterData;
  const sell = {
    prices: new Map<string, bigint>([
      ...variants.map((v) => [v.id, 1n] as [string, bigint]),
      ...many.map((k) => [k.id, 1n] as [string, bigint]),
    ]),
    kitIds: new Set(many.map((k) => k.id)),
  };
  const build = () => buildTargets(m, profile, new Random(5), sell, many);

  it('assembles a subset sized by two days of bouquet sales', () => {
    const t = build();
    const size = kitTypesPerStore(many.length, profile);
    expect(size).toBeLessThan(many.length);
    for (const kitsOfStore of t.kitTargets.values()) {
      expect(kitsOfStore.size).toBe(size);
      for (const target of kitsOfStore.values()) {
        expect(target).toBe(kitTarget(size, profile));
      }
    }
  });

  it('is deterministic and carries components only of its own kits', () => {
    const a = build();
    const b = build();
    expect(b.kitTargets).toEqual(a.kitTargets);
    for (const [storeId, kitsOfStore] of a.kitTargets) {
      const own = new Set(
        many
          .filter((k) => kitsOfStore.has(k.id))
          .map((k) => k.components[0].variantId),
      );
      const levels = a.storeTargets.get(storeId)!;
      for (const comp of comps) {
        // Components are not sold plain here, so only the own ones are carried.
        expect(levels.has(comp.id)).toBe(own.has(comp.id));
      }
    }
  });

  it('spreads the kits over the stores without repeats until all are taken', () => {
    const t = build();
    const size = kitTypesPerStore(many.length, profile);
    const all = [...t.kitTargets.values()].flatMap((k) => [...k.keys()]);
    expect(new Set(all).size).toBe(
      Math.min(many.length, t.kitTargets.size * size),
    );
  });
});

describe('kitTarget', () => {
  it('is demand times KIT_COVER_DAYS, at least 1', () => {
    expect(kitTarget(1, profile)).toBe(
      Math.ceil(totalKitDaily(profile) * KIT_COVER_DAYS),
    );
    expect(kitTarget(1000, profile)).toBe(1);
  });
});

describe('storeLevel', () => {
  it('follows demand for perishables with a floor of 1', () => {
    const rose = variant('r', true);
    expect(storeLevel(rose, 4)).toBe(Math.ceil(4 * STORE_COVER_DAYS));
    expect(storeLevel(rose, 0)).toBe(1);
    expect(storeLevel(rose, 0.1)).toBe(1);
  });

  it('keeps 2-8 for durable variants whatever the demand', () => {
    expect(storeLevel(variant('v', false, 0), 50)).toBe(2);
    expect(storeLevel(variant('v', false, 9), 0)).toBe(8);
  });
});

describe('kitShelfLifeLookup', () => {
  it('gives a kit the shortest perishable component life', () => {
    const byId = new Map([
      ['a', { shelfLifeDays: 7 }],
      ['b', { shelfLifeDays: 3 }],
      ['c', { shelfLifeDays: null }],
    ]);
    const life = kitShelfLifeLookup(byId, [
      {
        id: 'k',
        components: [
          { variantId: 'a', qty: 1 },
          { variantId: 'b', qty: 1 },
          { variantId: 'c', qty: 1 },
        ],
      },
      { id: 'k2', components: [{ variantId: 'c', qty: 1 }] },
    ]);
    expect(life('k')).toBe(3);
    expect(life('k2')).toBeNull();
    expect(life('a')).toBe(7);
  });
});
