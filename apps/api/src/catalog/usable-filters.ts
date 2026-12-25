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
  /** What the list shows and the counts count: products, not variants. */
  productId: string;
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

/** An id worth offering and how many products it finds, at least one. */
export interface UsableValue {
  id: string;
  products: number;
}

export interface UsableFilters {
  /** Products that satisfy everything chosen: the length of the whole list. */
  total: number;
  /** The same without the chosen store. */
  totalInAllStores: number;
  /**
   * Groups the products have at all, whatever is chosen: a group must not
   * disappear under the hand that ticks a value of another one.
   */
  groupIds: string[];
  /** Values that match at least one product together with the rest. */
  values: UsableValue[];
  /** Stores that have at least one product for the rest. */
  locations: UsableValue[];
  /** Lowest and highest price for the rest; null when it finds nothing. */
  priceMin: bigint | null;
  priceMax: bigint | null;
}

/** Counts products, each once, however many of its variants match. */
class ProductCounter {
  private readonly found = new Map<string, Set<string>>();

  add(id: string, productId: string): void {
    const products = this.found.get(id);
    if (products) products.add(productId);
    else this.found.set(id, new Set([productId]));
  }

  counts(): UsableValue[] {
    return [...this.found].map(([id, { size }]) => ({ id, products: size }));
  }
}

/**
 * Which filter values still find something (STF-09, STF-10, STF-11) and how
 * many products (STF-08). A value is checked against every other filter, not
 * against its own: inside a group values add up, so "white" stays usable
 * while "red" is chosen, the stores do not depend on the chosen store, nor
 * the price range on the chosen price. As in the product list, one variant
 * has to satisfy everything.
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
  const listed = new Set<string>();
  const listedInAllStores = new Set<string>();
  const groupIds = new Set<string>();
  const byValue = new ProductCounter();
  const byStore = new ProductCounter();
  let priceMin: bigint | null = null;
  let priceMax: bigint | null = null;

  for (const { id, productId, price, values } of candidates) {
    for (const value of values) groupIds.add(value.groupId);
    const missedGroups = [...chosenByGroup]
      .filter(([, ids]) => !values.some((value) => ids.has(value.id)))
      .map(([group]) => group);
    const inStore = !locationId || !!stock.get(locationId)?.has(id);
    const inPrice =
      (priceFrom === undefined || price >= priceFrom) &&
      (priceTo === undefined || price <= priceTo);

    if (!missedGroups.length && inPrice) {
      listedInAllStores.add(productId);
      for (const [store, ids] of stock) {
        if (ids.has(id)) byStore.add(store, productId);
      }
    }
    if (!missedGroups.length && inStore) {
      if (priceMin === null || price < priceMin) priceMin = price;
      if (priceMax === null || price > priceMax) priceMax = price;
    }
    // One missed group is fine for the values of that very group.
    if (!inStore || !inPrice || missedGroups.length > 1) continue;
    if (!missedGroups.length) listed.add(productId);
    for (const value of values) {
      if (!missedGroups.length || missedGroups[0] === value.groupId) {
        byValue.add(value.id, productId);
      }
    }
  }
  return {
    total: listed.size,
    totalInAllStores: listedInAllStores.size,
    groupIds: [...groupIds],
    values: byValue.counts(),
    locations: byStore.counts(),
    priceMin,
    priceMax,
  };
}
