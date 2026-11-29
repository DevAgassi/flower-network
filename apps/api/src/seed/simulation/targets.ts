import type { SeedProfile } from '../profiles.js';
import type { Random } from '../random.js';
import type { MasterData, StockableVariant } from '../seed-types.js';

/** Warehouses keep this multiple of what their stores keep. */
const WAREHOUSE_FACTOR = 1.5;

/** A store's level for a variant: popularity-based, 10-40 perishable, 2-8 other. */
export function storeLevel(variant: StockableVariant): number {
  const t = Math.min(1, variant.popularity / 3);
  return variant.perishable ? Math.round(10 + t * 30) : Math.round(2 + t * 6);
}

export interface Targets {
  storeTargets: Map<string, Map<string, number>>;
  warehouseTargets: Map<string, Map<string, number>>;
}

/**
 * Levels per store (a deterministic subset of the assortment) and per
 * warehouse (the sum of the levels of the stores it serves, times 1.5).
 */
export function buildTargets(
  master: MasterData,
  profile: SeedProfile,
  random: Random,
): Targets {
  const storeTargets = new Map<string, Map<string, number>>();
  for (const store of master.stores) {
    const own = random.fork(`targets:${store.name}`);
    const { min, max } = profile.storeAssortment;
    const count = Math.min(master.variants.length, own.int(min, max));
    // Weighted sampling without replacement (Efraimidis-Spirakis): popular
    // variants are carried by more stores.
    const keyed = master.variants.map((variant) => ({
      variant,
      key: own.next() ** (1 / Math.max(variant.popularity, 0.05)),
    }));
    const carried = new Set(
      [...keyed]
        .sort((a, b) => b.key - a.key)
        .slice(0, count)
        .map((k) => k.variant.id),
    );
    const levels = new Map<string, number>();
    for (const variant of master.variants) {
      if (carried.has(variant.id)) levels.set(variant.id, storeLevel(variant));
    }
    storeTargets.set(store.id, levels);
  }
  const warehouseTargets = new Map<string, Map<string, number>>();
  for (const warehouse of master.warehouses) {
    const sums = new Map<string, number>();
    for (const storeId of warehouse.storeIds) {
      for (const [variantId, level] of storeTargets.get(storeId) ?? []) {
        sums.set(variantId, (sums.get(variantId) ?? 0) + level);
      }
    }
    for (const [variantId, sum] of sums) {
      sums.set(variantId, Math.ceil(sum * WAREHOUSE_FACTOR));
    }
    warehouseTargets.set(warehouse.id, sums);
  }
  return { storeTargets, warehouseTargets };
}
