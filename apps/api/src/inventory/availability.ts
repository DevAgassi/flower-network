import type { KitType } from '../catalog/catalog.schema.js';

export interface AvailabilityRecipe {
  kitType: KitType;
  components: { variantId: string; qty: number }[];
}

export interface StockQuantities {
  physicalQty: number;
  reservedQty: number;
}

/** Stock rows by location id, then variant id; a missing row means 0. */
export type StockByLocation = ReadonlyMap<
  string,
  ReadonlyMap<string, StockQuantities>
>;

/** Pieces of one variant a location can sell: physical minus reserved, never below 0. */
export function shelfQty(row: StockQuantities | undefined): number {
  return row ? Math.max(0, row.physicalQty - row.reservedQty) : 0;
}

/**
 * How many of each variant each location can sell, for every requested pair.
 * `none` / `stocked`: the shelf quantity. `made_to_order`: whole bouquets the
 * components of the location make (the kit's own stock row is ignored; no
 * components is 0). A variant without a recipe entry (unknown) is 0.
 * Components are read as plain shelf quantities.
 */
export function computeAvailability(
  variantIds: readonly string[],
  locationIds: readonly string[],
  recipes: ReadonlyMap<string, AvailabilityRecipe>,
  stock: StockByLocation,
): Map<string, Map<string, number>> {
  const result = new Map<string, Map<string, number>>();
  for (const variantId of variantIds) {
    const recipe = recipes.get(variantId);
    const perLocation = new Map<string, number>();
    for (const locationId of locationIds) {
      const rows = stock.get(locationId);
      let qty = 0;
      if (recipe?.kitType === 'made_to_order') {
        qty = recipe.components.length
          ? Math.min(
              ...recipe.components.map((c) =>
                Math.floor(shelfQty(rows?.get(c.variantId)) / c.qty),
              ),
            )
          : 0;
      } else if (recipe) {
        qty = shelfQty(rows?.get(variantId));
      }
      perLocation.set(locationId, qty);
    }
    result.set(variantId, perLocation);
  }
  return result;
}

/**
 * Variant ids a location can sell (availability > 0). `stock` holds the
 * location's rows; `recipes` must cover every shelf candidate and every
 * `made_to_order` kit in `kitIds`. Shelf variants (`none`, `stocked`) count by
 * their own row; a kit's own row is ignored; kits come from `kitIds` only.
 */
export function selectAvailableVariantIds(
  locationId: string,
  stock: ReadonlyMap<string, StockQuantities>,
  recipes: ReadonlyMap<string, AvailabilityRecipe>,
  kitIds: readonly string[],
): string[] {
  const result: string[] = [];
  for (const [variantId, row] of stock) {
    const kitType = recipes.get(variantId)?.kitType;
    if (!kitType || kitType === 'made_to_order') continue;
    if (shelfQty(row) > 0) result.push(variantId);
  }
  const kits = kitIds.filter(
    (id) => recipes.get(id)?.kitType === 'made_to_order',
  );
  const qty = computeAvailability(
    kits,
    [locationId],
    recipes,
    new Map([[locationId, stock]]),
  );
  for (const id of kits) {
    if ((qty.get(id)?.get(locationId) ?? 0) > 0) result.push(id);
  }
  return result;
}
