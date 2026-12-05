import type { SeedProfile } from '../profiles.js';
import type { Random } from '../random.js';
import type { MasterData, StockableVariant } from '../seed-types.js';
import type { StockedKit } from './assemblies.js';
import { DURABLE_GROUPS, DURABLE_PERIOD_DAYS } from './receipts.js';
import {
  dailyDemand,
  KIT_COVER_DAYS,
  kitDailyDemand,
  kitTypesPerStore,
  STORE_COVER_DAYS,
  storeLevel,
} from './demand.js';
import type { Sellable } from './sales.js';

/**
 * Warehouses keep this multiple of what their stores keep; durable groups
 * also the stores' demand until their next delivery (`DURABLE_PERIOD_DAYS`).
 */
const WAREHOUSE_FACTOR = 1.5;

export { STORE_COVER_DAYS, storeLevel };

/** Rounds of dropping slow perishables (shares renormalise after each). */
const MAX_PRUNE_ROUNDS = 10;

/** Bouquets of one type a store keeps assembled: demand x `KIT_COVER_DAYS`. */
export function kitTarget(
  kitCount: number,
  profile: Pick<SeedProfile, 'salesPerStoreDay'>,
): number {
  return Math.max(
    1,
    Math.ceil(kitDailyDemand(kitCount, profile) * KIT_COVER_DAYS),
  );
}

/**
 * Pieces of a component that assemble the target of each of the store's kits
 * at once (sum over the kits).
 */
function componentFloor(
  kits: readonly StockedKit[],
  variantId: string,
  target: number,
): number {
  let floor = 0;
  for (const kit of kits) {
    for (const c of kit.components) {
      if (c.variantId === variantId) floor += c.qty * target;
    }
  }
  return floor;
}

export interface Targets {
  /** Store -> stocked kit -> bouquets kept assembled. */
  kitTargets: Map<string, Map<string, number>>;
  storeTargets: Map<string, Map<string, number>>;
  warehouseTargets: Map<string, Map<string, number>>;
}

/**
 * Levels per store and per warehouse (the sum of the levels of the stores it
 * serves, times 1.5; for packaging, gifts and plants, which arrive every two
 * weeks, plus the stores' demand over that period). A store assembles a
 * subset of the sellable stocked kits (`kitTypesPerStore`, consecutive kits
 * of one shuffled ring, so the stores together cover all kits) and carries their components (assemblies need
 * them) plus a deterministic, popularity-weighted pick of the variants the
 * counter sells, up to the profile's assortment size. Other
 * variants are never carried. Perishable picks that would not sell within
 * their shelf life (demand x shelf life < 1 piece) are dropped, so a store may
 * carry fewer than `storeAssortment.min` variants. A component's level is at
 * least what assembles the targets of the store's kits at once.
 */
export function buildTargets(
  master: MasterData,
  profile: SeedProfile,
  random: Random,
  sellable: Pick<Sellable, 'prices' | 'kitIds'>,
  kits: readonly StockedKit[],
): Targets {
  const isPlainSellable = (v: StockableVariant) =>
    sellable.prices.has(v.id) && !sellable.kitIds.has(v.id);
  const storeTargets = new Map<string, Map<string, number>>();
  const storeDemand = new Map<string, Map<string, number>>();
  const kitTargets = new Map<string, Map<string, number>>();
  const typeCount = kitTypesPerStore(kits.length, profile);
  const target = kitTarget(typeCount, profile);
  // One shuffled ring of kits for the network; each store takes the next
  // `typeCount` kits after the previous store's, so every kit is assembled
  // somewhere once the stores together have room for all of them.
  const ring = random.fork('kits').sample(kits, kits.length);
  for (const [index, store] of master.stores.entries()) {
    const chosen = new Set(
      Array.from(
        { length: typeCount },
        (_, n) => ring[(index * typeCount + n) % ring.length],
      ),
    );
    const ownKits = kits.filter((k) => chosen.has(k));
    const componentIds = new Set(
      ownKits.flatMap((k) => k.components.map((c) => c.variantId)),
    );
    const forced = master.variants.filter((v) => componentIds.has(v.id));
    const pool = master.variants.filter(
      (v) => isPlainSellable(v) && !componentIds.has(v.id),
    );
    const own = random.fork(`targets:${store.name}`);
    const { min, max } = profile.storeAssortment;
    const wanted = own.int(min, max);
    const count = Math.max(0, Math.min(pool.length, wanted - forced.length));
    // Weighted sampling without replacement (Efraimidis-Spirakis): popular
    // variants are carried by more stores.
    const keyed = pool.map((variant) => ({
      variant,
      key: own.next() ** (1 / Math.max(variant.popularity, 0.05)),
    }));
    let picked = [...keyed]
      .sort((a, b) => b.key - a.key)
      .slice(0, count)
      .map((k) => k.variant);
    const demandOf = (list: readonly StockableVariant[]) => {
      const carried = [...forced, ...list];
      return dailyDemand({
        carried,
        sellableIds: new Set(carried.filter(isPlainSellable).map((v) => v.id)),
        kits: ownKits,
        profile,
      });
    };
    let demand = demandOf(picked);
    for (let round = 0; round < MAX_PRUNE_ROUNDS; round++) {
      const kept = picked.filter(
        (v) =>
          !v.perishable ||
          v.shelfLifeDays === null ||
          demand.get(v.id)! * v.shelfLifeDays >= 1,
      );
      if (kept.length === picked.length) break;
      picked = kept;
      demand = demandOf(picked);
    }
    const levels = new Map<string, number>();
    for (const variant of master.variants) {
      if (!demand.has(variant.id)) continue;
      levels.set(
        variant.id,
        Math.max(
          storeLevel(variant, demand.get(variant.id)!),
          componentFloor(ownKits, variant.id, target),
        ),
      );
    }
    storeTargets.set(store.id, levels);
    storeDemand.set(store.id, demand);
    kitTargets.set(store.id, new Map(ownKits.map((k) => [k.id, target])));
  }
  const durable = new Set(
    master.variants
      .filter((v) => DURABLE_GROUPS.includes(v.group))
      .map((v) => v.id),
  );
  const warehouseTargets = new Map<string, Map<string, number>>();
  for (const warehouse of master.warehouses) {
    const levels = new Map<string, number>();
    const demand = new Map<string, number>();
    for (const storeId of warehouse.storeIds) {
      for (const [variantId, level] of storeTargets.get(storeId) ?? []) {
        levels.set(variantId, (levels.get(variantId) ?? 0) + level);
        const daily = storeDemand.get(storeId)?.get(variantId) ?? 0;
        demand.set(variantId, (demand.get(variantId) ?? 0) + daily);
      }
    }
    const targets = new Map<string, number>();
    for (const [variantId, sum] of levels) {
      const untilDelivery = durable.has(variantId)
        ? demand.get(variantId)! * DURABLE_PERIOD_DAYS
        : 0;
      targets.set(variantId, Math.ceil(sum * WAREHOUSE_FACTOR + untilDelivery));
    }
    warehouseTargets.set(warehouse.id, targets);
  }
  return { storeTargets, warehouseTargets, kitTargets };
}
