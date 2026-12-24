/** An option value with the type it belongs to. */
export interface TypedOptionValue {
  id: string;
  optionTypeId: string;
}

/** A variant the storefront could list, before the filters of the panel. */
export interface FilterCandidate {
  id: string;
  /** Minor units. */
  price: bigint;
  values: readonly TypedOptionValue[];
}

/** What the visitor has chosen besides the category and the text. */
export interface ChosenFilters {
  options: readonly TypedOptionValue[];
  locationId?: string;
  /** Both ends included, minor units. */
  priceFrom?: bigint;
  priceTo?: bigint;
}

export interface UsableFilters {
  /**
   * Option types the products have at all, whatever is chosen: a group must
   * not disappear under the hand that ticks a value of another one.
   */
  optionTypeIds: string[];
  /** Option values that match at least one product together with the rest. */
  optionValueIds: string[];
  /** Stores that have at least one product for the rest. */
  locationIds: string[];
  /** Lowest and highest price for the rest; null when it finds nothing. */
  priceMin: bigint | null;
  priceMax: bigint | null;
}

/**
 * Which filter values still find something (STF-09, STF-10). A value is
 * checked against every other filter, not against its own: inside an option
 * type values add up, so "white" stays usable while "red" is chosen, the
 * stores do not depend on the chosen store, nor the price range on the chosen
 * price. As in the product list, one variant has to satisfy everything.
 *
 * `available` holds the variants each store can sell now.
 */
export function usableFilters(
  candidates: readonly FilterCandidate[],
  chosen: ChosenFilters,
  available: ReadonlyMap<string, readonly string[]>,
): UsableFilters {
  const { locationId, priceFrom, priceTo } = chosen;
  const chosenByType = new Map<string, Set<string>>();
  for (const value of chosen.options) {
    const ids = chosenByType.get(value.optionTypeId);
    if (ids) ids.add(value.id);
    else chosenByType.set(value.optionTypeId, new Set([value.id]));
  }
  const stock = new Map(
    [...available].map(([store, ids]) => [store, new Set(ids)]),
  );
  const optionTypeIds = new Set<string>();
  const optionValueIds = new Set<string>();
  const locationIds = new Set<string>();
  let priceMin: bigint | null = null;
  let priceMax: bigint | null = null;

  for (const { id, price, values } of candidates) {
    for (const value of values) optionTypeIds.add(value.optionTypeId);
    const missedTypes = [...chosenByType]
      .filter(([, ids]) => !values.some((value) => ids.has(value.id)))
      .map(([type]) => type);
    const inStore = !locationId || !!stock.get(locationId)?.has(id);
    const inPrice =
      (priceFrom === undefined || price >= priceFrom) &&
      (priceTo === undefined || price <= priceTo);

    if (!missedTypes.length && inPrice) {
      for (const [store, ids] of stock) if (ids.has(id)) locationIds.add(store);
    }
    if (!missedTypes.length && inStore) {
      if (priceMin === null || price < priceMin) priceMin = price;
      if (priceMax === null || price > priceMax) priceMax = price;
    }
    // One missed type is fine for the values of that very type.
    if (!inStore || !inPrice || missedTypes.length > 1) continue;
    for (const value of values) {
      if (!missedTypes.length || missedTypes[0] === value.optionTypeId) {
        optionValueIds.add(value.id);
      }
    }
  }
  return {
    optionTypeIds: [...optionTypeIds],
    optionValueIds: [...optionValueIds],
    locationIds: [...locationIds],
    priceMin,
    priceMax,
  };
}
