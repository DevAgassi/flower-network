import type { CartLineView } from './cart-logic';

// Which store can prepare the whole cart. The API decides whether the chosen
// store can; this only tells the customer about the other stores.

/** Pieces a store can sell, by store id and variant id; a missing one is 0. */
export type CartStock = Record<string, Record<string, number>>;

type Line = Pick<CartLineView, 'variantId' | 'qty' | 'issues'>;
interface Store {
  id: string;
  name: string;
}

export interface StoreFit extends Store {
  /** Variants the store does not have enough of. */
  missing: string[];
}

/** What every store lacks of the cart. A line no store sells is not counted. */
export function storeFits(
  lines: readonly Line[],
  stores: readonly Store[],
  stock: CartStock,
): StoreFit[] {
  const sold = lines.filter((line) => !line.issues.includes('not_available'));
  return stores.map(({ id, name }) => ({
    id,
    name,
    missing: sold
      .filter((line) => (stock[id]?.[line.variantId] ?? 0) < line.qty)
      .map((line) => line.variantId),
  }));
}

/** The stores with the fewest missing lines first; the order stays for equals. */
const byMissing = (a: StoreFit, b: StoreFit) =>
  a.missing.length - b.missing.length;

/** Other stores with enough of one line, the best for the whole cart first. */
export function storesWith(
  fits: readonly StoreFit[],
  variantId: string,
  currentStoreId: string | null,
): StoreFit[] {
  return fits
    .filter(
      (fit) => fit.id !== currentStoreId && !fit.missing.includes(variantId),
    )
    .sort(byMissing);
}

/**
 * The store that lacks the least when none has the whole cart; null when some
 * store has everything, or when none has any of it.
 */
export function closestStore(
  fits: readonly StoreFit[],
  lines: number,
): StoreFit | null {
  const [best] = [...fits].sort(byMissing);
  return best && best.missing.length > 0 && best.missing.length < lines
    ? best
    : null;
}
