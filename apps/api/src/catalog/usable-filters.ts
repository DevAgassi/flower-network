/**
 * A value of the filter panel with its group: an option value with its option
 * type, or a taxon with its taxonomy. Values of one group add up, groups
 * narrow each other.
 */
export interface FilterValue {
  id: string;
  groupId: string;
}

/** A variant the storefront could list, before the filters of the panel. */
export interface FilterCandidate {
  id: string;
  /** Minor units. */
  price: bigint;
  /** A taxon comes with its ancestors: a parent holds the products below it. */
  values: readonly FilterValue[];
}

/** What the visitor has chosen besides the category of the page and the text. */
export interface ChosenFilters {
  values: readonly FilterValue[];
  locationId?: string;
  /** Both ends included, minor units. */
  priceFrom?: bigint;
  priceTo?: bigint;
}

export interface UsableFilters {
  /**
   * Groups the products have at all, whatever is chosen: a group must not
   * disappear under the hand that ticks a value of another one.
   */
  groupIds: string[];
  /** Values that match at least one product together with the rest. */
  valueIds: string[];
  /** Stores that have at least one product for the rest. */
  locationIds: string[];
  /** Lowest and highest price for the rest; null when it finds nothing. */
  priceMin: bigint | null;
  priceMax: bigint | null;
}

/**
 * Which filter values still find something (STF-09, STF-10, STF-11). A value
 * is checked against every other filter, not against its own: inside a group
 * values add up, so "white" stays usable while "red" is chosen, the stores do
 * not depend on the chosen store, nor the price range on the chosen price. As
 * in the product list, one variant has to satisfy everything.
 *
 * `available` holds the variants each store can sell now.
 */
export function usableFilters(
  candidates: readonly FilterCandidate[],
  chosen: ChosenFilters,
  available: ReadonlyMap<string, readonly string[]>,
): UsableFilters {
  const { locationId, priceFrom, priceTo } = chosen;
  const chosenByGroup = new Map<string, Set<string>>();
  for (const value of chosen.values) {
    const ids = chosenByGroup.get(value.groupId);
    if (ids) ids.add(value.id);
    else chosenByGroup.set(value.groupId, new Set([value.id]));
  }
  const stock = new Map(
    [...available].map(([store, ids]) => [store, new Set(ids)]),
  );
  const groupIds = new Set<string>();
  const valueIds = new Set<string>();
  const locationIds = new Set<string>();
  let priceMin: bigint | null = null;
  let priceMax: bigint | null = null;

  for (const { id, price, values } of candidates) {
    for (const value of values) groupIds.add(value.groupId);
    const missedGroups = [...chosenByGroup]
      .filter(([, ids]) => !values.some((value) => ids.has(value.id)))
      .map(([group]) => group);
    const inStore = !locationId || !!stock.get(locationId)?.has(id);
    const inPrice =
      (priceFrom === undefined || price >= priceFrom) &&
      (priceTo === undefined || price <= priceTo);

    if (!missedGroups.length && inPrice) {
      for (const [store, ids] of stock) if (ids.has(id)) locationIds.add(store);
    }
    if (!missedGroups.length && inStore) {
      if (priceMin === null || price < priceMin) priceMin = price;
      if (priceMax === null || price > priceMax) priceMax = price;
    }
    // One missed group is fine for the values of that very group.
    if (!inStore || !inPrice || missedGroups.length > 1) continue;
    for (const value of values) {
      if (!missedGroups.length || missedGroups[0] === value.groupId) {
        valueIds.add(value.id);
      }
    }
  }
  return {
    groupIds: [...groupIds],
    valueIds: [...valueIds],
    locationIds: [...locationIds],
    priceMin,
    priceMax,
  };
}
