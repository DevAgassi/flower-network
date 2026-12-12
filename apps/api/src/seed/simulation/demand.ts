import type { SeedProfile } from '../profiles.js';
import type { StockGroup } from '../network-data.js';
import type { StockedKit } from './assemblies.js';
import {
  KIT_CHANCE_PER_LINE,
  MAX_LINES,
  meanQuantity,
  meanQuantityCapped,
} from './sales.js';

/** An online order has 1 to this many lines (`online-orders.ts`). */
export const ONLINE_MAX_LINES = 3;
/** Share of online order lines that are bouquets (stocked or made to order). */
export const ONLINE_KIT_LINE_SHARE = 0.5;
/** Share of bouquet lines that are stocked kits when both kinds are on offer. */
export const ONLINE_STOCKED_KIT_SHARE = 0.7;

/** What the demand model reads from a profile. */
export type DemandProfile = Pick<
  SeedProfile,
  'salesPerStoreDay' | 'onlineOrdersPerStoreDay'
>;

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
  profile: DemandProfile;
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
export function totalKitDaily(profile: DemandProfile): number {
  const counter =
    meanTickets(profile) *
    meanUpTo(MAX_LINES) *
    KIT_CHANCE_PER_LINE *
    meanQuantity('kit');
  // Online bouquet lines: a made-to-order kit takes its components at
  // handover, which the model leaves out (they are ordinary variants).
  const online =
    meanOnlineOrders(profile) *
    meanUpTo(ONLINE_MAX_LINES) *
    ONLINE_KIT_LINE_SHARE *
    ONLINE_STOCKED_KIT_SHARE *
    meanQuantity('kit');
  return counter + online;
}

/**
 * How many bouquet types a store assembles: its bouquet sales of
 * `KIT_TYPES_DAYS` days, at least 1, at most the sellable kits.
 */
export function kitTypesPerStore(
  availableKits: number,
  profile: DemandProfile,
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
  profile: DemandProfile,
): number {
  return kitCount <= 0 ? 0 : totalKitDaily(profile) / kitCount;
}

const meanTickets = (profile: DemandProfile): number =>
  (profile.salesPerStoreDay.min + profile.salesPerStoreDay.max) / 2;

/** Online orders a store receives per day, on average. */
const meanOnlineOrders = (profile: DemandProfile): number =>
  (profile.onlineOrdersPerStoreDay.min + profile.onlineOrdersPerStoreDay.max) /
  2;

/** Plain-variant lines per day: counter tickets and online orders. */
function plainLinesPerDay(profile: DemandProfile): number {
  const counter =
    meanTickets(profile) * meanUpTo(MAX_LINES) * (1 - KIT_CHANCE_PER_LINE);
  const online =
    meanOnlineOrders(profile) *
    meanUpTo(ONLINE_MAX_LINES) *
    (1 - ONLINE_KIT_LINE_SHARE);
  return counter + online;
}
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
  const plainLines = plainLinesPerDay(profile);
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
