/** Pure helpers of the stock count screens. */

export const MAX_COUNTED_QTY = 1_000_000;
export const MAX_COUNT_LINES = 1000;

/** Text of a "counted" input → whole number from 0 to the maximum, or null when it is not one (empty included). */
export function parseCounted(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,7}$/.test(value)) return null;
  const qty = Number(value);
  return qty <= MAX_COUNTED_QTY ? qty : null;
}

/** Counted minus expected; null while either is unknown (unsaved line, empty or invalid input). */
export function countDifference(
  counted: number | null,
  expected: number | null,
): number | null {
  return counted === null || expected === null ? null : counted - expected;
}

export interface CountSummary {
  /** Lines with a non-zero difference. */
  differing: number;
  /** Sum of the shortages, positive. */
  short: number;
  /** Sum of the surpluses. */
  found: number;
}

export function summarizeCount(
  lines: readonly { differenceQty: number }[],
): CountSummary {
  let differing = 0;
  let short = 0;
  let found = 0;
  for (const { differenceQty } of lines) {
    if (differenceQty < 0) short -= differenceQty;
    else if (differenceQty > 0) found += differenceQty;
    if (differenceQty !== 0) differing += 1;
  }
  return { differing, short, found };
}

/**
 * Variants of a location's stock that "Add all stock" adds: on the shelf
 * (`physicalQty > 0`), not on the form yet, and only as many as still fit.
 */
export function stockToAdd<
  T extends { variantId: string; physicalQty: number },
>(
  stock: readonly T[],
  onForm: ReadonlySet<string>,
  room: number,
): { add: T[]; truncated: boolean } {
  const candidates = stock.filter(
    (item) => item.physicalQty > 0 && !onForm.has(item.variantId),
  );
  const fit = Math.max(0, room);
  return { add: candidates.slice(0, fit), truncated: candidates.length > fit };
}
