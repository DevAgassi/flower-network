import type { SeedProfile } from '../profiles.js';
import type { StockGroup } from '../network-data.js';
import type { StockedKit } from './assemblies.js';
import {
  KIT_CHANCE_PER_LINE,
  MAX_LINES,
  meanQuantity,
  meanQuantityCapped,
} from './sales.js';

/**
 * Days of demand a store holds of a perishable variant: transfers run Monday
 * to Saturday, so Saturday's delivery covers Sunday, plus a margin.
 */
export const STORE_COVER_DAYS = 2.5;

/** Rounds of the demand/level fixed point. */
const MAX_FIXED_POINT_ROUNDS = 10;

/**
 * A store's level for a variant: perishable follows demand (at least 1),
 * the rest (they do not wilt) is popularity-based, 2-8.
 */
export function storeLevel(
  variant: Pick<DemandVariant, 'perishable' | 'popularity'>,
  demandPerDay: number,
): number {
  if (variant.perishable) {
    return Math.max(1, Math.ceil(demandPerDay * STORE_COVER_DAYS));
  }
  const t = Math.min(1, variant.popularity / 3);
  return Math.round(2 + t * 6);
}

/**
 * Pieces per day sold of a variant picked `picksPerDay` times: a draw is cut
 * by what the shelf holds, and the shelf level follows the demand, so the two
 * are solved together (a few rounds; a slow variant ends at level 1, one
 * piece per pick).
 */
export function cappedDemand(
  variant: DemandVariant,
  picksPerDay: number,
): number {
  let demand = picksPerDay * meanQuantity(variant.group);
  let level = storeLevel(variant, demand);
  for (let i = 0; i < MAX_FIXED_POINT_ROUNDS; i++) {
    demand = picksPerDay * meanQuantityCapped(variant.group, level);
    const next = storeLevel(variant, demand);
    if (next === level) break;
    level = next;
  }
  return demand;
}

/** A variant a store carries, as far as demand is concerned. */
export interface DemandVariant {
  id: string;
  popularity: number;
  group: StockGroup;
  perishable: boolean;
}

export interface DemandInput {
  /** Variants the store carries. */
  carried: readonly DemandVariant[];
  /** Carried variants the counter sells as plain variants (not kits). */
  sellableIds: ReadonlySet<string>;
  /** The store's own stocked kits (their components are carried). */
  kits: readonly StockedKit[];
  profile: Pick<SeedProfile, 'salesPerStoreDay'>;
}

/** Mean of the integers 1..n. */
const meanUpTo = (n: number): number => (1 + n) / 2;

/**
 * Days of bouquet sales a store covers with different bouquet types: a shop
 * keeps as many types as it sells in about two days, so each bouquet sells
 * within its shelf life.
 */
export const KIT_TYPES_DAYS = 2;

/** Days of sales a store keeps assembled of one bouquet type (assembly runs daily). */
export const KIT_COVER_DAYS = 1.5;

/** Bouquets a store sells per day, all types together. */
export function totalKitDaily(
  profile: Pick<SeedProfile, 'salesPerStoreDay'>,
): number {
  return (
    meanTickets(profile) *
    meanUpTo(MAX_LINES) *
    KIT_CHANCE_PER_LINE *
    meanQuantity('kit')
  );
}

/**
 * How many bouquet types a store assembles: its bouquet sales of
 * `KIT_TYPES_DAYS` days, at least 1, at most the sellable kits.
 */
export function kitTypesPerStore(
  availableKits: number,
  profile: Pick<SeedProfile, 'salesPerStoreDay'>,
): number {
  if (availableKits <= 0) return 0;
  return Math.max(
    1,
    Math.min(
      availableKits,
      Math.round(totalKitDaily(profile) * KIT_TYPES_DAYS),
    ),
  );
}

/** Pieces of one bouquet type sold per day when the store keeps `kitCount` types. */
export function kitDailyDemand(
  kitCount: number,
  profile: Pick<SeedProfile, 'salesPerStoreDay'>,
): number {
  return kitCount <= 0 ? 0 : totalKitDaily(profile) / kitCount;
}

const meanTickets = (profile: Pick<SeedProfile, 'salesPerStoreDay'>): number =>
  (profile.salesPerStoreDay.min + profile.salesPerStoreDay.max) / 2;

/**
 * Expected pieces per day of each carried variant in one store:
 * - counter sales: tickets per day x plain lines per ticket x the variant's
 *   popularity share among the carried sellable plain variants x mean
 *   quantity of its group, cut by the shelf level (`cappedDemand`);
 * - assemblies (make-to-stock, so they follow bouquet sales): the recipe
 *   quantity of the component x `kitDailyDemand` of each kit that uses it.
 * Built from the planners' own constants, so they move the stock together.
 */
export function dailyDemand(input: DemandInput): Map<string, number> {
  const { carried, sellableIds, kits, profile } = input;
  const demand = new Map<string, number>(carried.map((v) => [v.id, 0]));
  const plainLines =
    meanTickets(profile) * meanUpTo(MAX_LINES) * (1 - KIT_CHANCE_PER_LINE);
  const sold = carried.filter((v) => sellableIds.has(v.id));
  const popularity = sold.reduce((sum, v) => sum + v.popularity, 0);
  for (const v of sold) {
    const share = popularity > 0 ? v.popularity / popularity : 1 / sold.length;
    demand.set(v.id, cappedDemand(v, plainLines * share));
  }
  const kitDaily = kitDailyDemand(kits.length, profile);
  for (const kit of kits) {
    for (const c of kit.components) {
      if (!demand.has(c.variantId)) continue;
      demand.set(c.variantId, demand.get(c.variantId)! + c.qty * kitDaily);
    }
  }
  return demand;
}
