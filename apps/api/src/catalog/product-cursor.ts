/**
 * Cursor of the storefront product list: the id of the last product, and in a
 * list by price also its price at that moment (STF-10). The price travels
 * with the cursor, so the next page starts at the right place even when the
 * product has changed its price or is gone.
 */
export const PRODUCT_CURSOR =
  /^(?:\d{1,18}_)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ProductCursor {
  id: string;
  /** Null in the list by age. */
  price: bigint | null;
}

/** Reads a cursor that matches `PRODUCT_CURSOR`. */
export function parseProductCursor(cursor: string): ProductCursor {
  const [price, id] = cursor.split('_');
  return id === undefined
    ? { id: cursor, price: null }
    : { id, price: BigInt(price) };
}

export function priceCursor(id: string, price: bigint): string {
  return `${price}_${id}`;
}
