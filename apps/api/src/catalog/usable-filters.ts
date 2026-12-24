/** An option value with the type it belongs to. */
export interface TypedOptionValue {
  id: string;
  optionTypeId: string;
}

/** A variant the storefront could list, before the option and store filters. */
export interface FilterCandidate {
  id: string;
  values: readonly TypedOptionValue[];
}

export interface UsableFilters {
  /**
   * Option types the products have at all, whatever is chosen: a group must
   * not disappear under the hand that ticks a value of another one.
   */
  optionTypeIds: string[];
  /** Option values that match at least one product together with the rest. */
  optionValueIds: string[];
  /** Stores that have at least one product for the chosen options. */
  locationIds: string[];
}

/**
 * Which filter values still find something (STF-09). A value is checked
 * against the other option types and the store, not against its own type:
 * inside a type values add up, so "white" stays usable while "red" is chosen.
 * A store is checked against the options, not against the chosen store. As in
 * the product list, one variant has to satisfy everything.
 *
 * `available` holds the variants each store can sell now.
 */
export function usableFilters(
  candidates: readonly FilterCandidate[],
  chosen: readonly TypedOptionValue[],
  available: ReadonlyMap<string, readonly string[]>,
  locationId?: string,
): UsableFilters {
  const chosenByType = new Map<string, Set<string>>();
  for (const value of chosen) {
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

  for (const { id, values } of candidates) {
    for (const value of values) optionTypeIds.add(value.optionTypeId);
    const missedTypes = [...chosenByType]
      .filter(([, ids]) => !values.some((value) => ids.has(value.id)))
      .map(([type]) => type);
    if (!missedTypes.length) {
      for (const [store, ids] of stock) if (ids.has(id)) locationIds.add(store);
    }
    if (locationId && !stock.get(locationId)?.has(id)) continue;
    // One missed type is fine for the values of that very type.
    if (missedTypes.length > 1) continue;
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
  };
}
