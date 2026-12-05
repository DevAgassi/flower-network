import type { KitType } from '../catalog/catalog.schema.js';
import { type StockKey, stockKey } from './stock-plan.js';

/** What the plan needs to know about a variant: its kit type and components. */
export interface ReservationRecipe {
  kitType: KitType;
  components: { variantId: string; qty: number }[];
}

/**
 * One document line asking for pieces of a variant, or (a custom bouquet,
 * POS-04) for its own explicit components: `qty` bouquets of `components`
 * (pieces per bouquet), with no recipe lookup.
 */
export type ReservationLine =
  | { lineId: string; variantId: string; qty: number }
  | {
      lineId: string;
      qty: number;
      components: readonly { variantId: string; qty: number }[];
    };

/** Pieces of one stock variant held for one document line. */
export interface PlannedReservation {
  lineId: string;
  variantId: string;
  qty: number;
}

/** A key the stock cannot cover; the body of the `409`. */
export interface StockShortage extends StockKey {
  available: number;
  requested: number;
}

/**
 * Expands lines into stock rows to reserve: a `made_to_order` kit holds its
 * components (`qty` × component quantity), any other variant itself. Also
 * returns the total demand per key. A kit without components or a variant
 * without a recipe is a bug of the caller (it checked the cart first) and
 * throws a plain `Error`.
 */
export function planReservation(
  locationId: string,
  lines: readonly ReservationLine[],
  recipes: ReadonlyMap<string, ReservationRecipe>,
): { reservations: PlannedReservation[]; demand: Map<string, StockShortage> } {
  const reservations: PlannedReservation[] = [];
  const demand = new Map<string, StockShortage>();
  const add = (lineId: string, variantId: string, qty: number) => {
    reservations.push({ lineId, variantId, qty });
    const key = stockKey({ locationId, variantId });
    const entry = demand.get(key) ?? {
      locationId,
      variantId,
      available: 0,
      requested: 0,
    };
    entry.requested += qty;
    demand.set(key, entry);
  };
  for (const line of lines) {
    if (!Number.isInteger(line.qty) || line.qty <= 0) {
      throw new Error(`Invalid reservation quantity ${line.qty}`);
    }
    if ('components' in line) {
      if (!line.components.length) {
        throw new Error(`Line ${line.lineId} has no components`);
      }
      for (const c of line.components) {
        if (!Number.isInteger(c.qty) || c.qty <= 0) {
          throw new Error(`Invalid component quantity ${c.qty}`);
        }
        add(line.lineId, c.variantId, line.qty * c.qty);
      }
      continue;
    }
    const recipe = recipes.get(line.variantId);
    if (!recipe) throw new Error(`No recipe for variant ${line.variantId}`);
    if (recipe.kitType === 'made_to_order') {
      if (!recipe.components.length) {
        throw new Error(`Kit ${line.variantId} has no components`);
      }
      for (const c of recipe.components) {
        add(line.lineId, c.variantId, line.qty * c.qty);
      }
    } else {
      add(line.lineId, line.variantId, line.qty);
    }
  }
  return { reservations, demand };
}

/**
 * Keys where `physical - reserved` is below the demand. `stock` holds the
 * locked rows (a missing key counts as 0). `available` is never negative.
 */
export function findShortages(
  demand: ReadonlyMap<string, StockShortage>,
  stock: readonly (StockKey & { physicalQty: number; reservedQty: number })[],
): StockShortage[] {
  const free = new Map(
    stock.map((r) => [stockKey(r), r.physicalQty - r.reservedQty]),
  );
  const short: StockShortage[] = [];
  for (const [key, d] of demand) {
    const have = free.get(key) ?? 0;
    if (have < d.requested) {
      short.push({
        locationId: d.locationId,
        variantId: d.variantId,
        available: Math.max(0, have),
        requested: d.requested,
      });
    }
  }
  return short;
}
