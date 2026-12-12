/** Pure helpers of the return screens: one row per order line (and decision), checks before submit. */

export const RETURN_REASONS = [
  'quality',
  'damaged',
  'wrong_item',
  'delivery_failed',
  'changed_mind',
  'other',
] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

export const RETURN_DECISIONS = [
  'restock',
  'write_off',
  'not_returned',
] as const;
export type ReturnDecision = (typeof RETURN_DECISIONS)[number];

/** The part of an order line the form needs (`StaffOrderItem` of the API). */
export interface OrderLine {
  id: string;
  kind: 'variant' | 'custom_bouquet';
  productName: string;
  sku: string | null;
  qty: number;
  components: readonly unknown[];
}

/** An item as the API keeps it (`ReturnItem`). */
export interface SavedItem {
  orderItemId: string;
  qty: number;
  decision: ReturnDecision;
}

export interface Row {
  /** Local key: a line may have several rows after an edit. */
  key: string;
  orderItemId: string;
  /** Raw text of the quantity field, parsed on submit. */
  qty: string;
  decision: ReturnDecision;
}

/** A sold line can be restocked only when it is a plain catalog variant: kits and custom bouquets cannot be taken apart. */
export function isRestockable(line: OrderLine): boolean {
  return line.kind === 'variant' && line.components.length === 0;
}

/** Decisions the select offers for a line. */
export function decisionsFor(line: OrderLine): ReturnDecision[] {
  return RETURN_DECISIONS.filter(
    (decision) => decision !== 'restock' || isRestockable(line),
  );
}

/**
 * The rows of the form: the saved items of each line (several when the line
 * was split by decision), or one empty row. The default decision is
 * `write_off`, the usual case.
 */
export function buildRows(
  lines: readonly OrderLine[],
  saved: readonly SavedItem[] = [],
): Row[] {
  return lines.flatMap((line) => {
    const own = saved.filter(
      (item) => item.orderItemId.toLowerCase() === line.id.toLowerCase(),
    );
    if (own.length === 0) {
      return [
        {
          key: `${line.id}/new`,
          orderItemId: line.id,
          qty: '0',
          decision: 'write_off' as const,
        },
      ];
    }
    return own.map((item) => ({
      key: `${line.id}/${item.decision}`,
      orderItemId: line.id,
      qty: String(item.qty),
      decision: item.decision,
    }));
  });
}

/** Text of a quantity field → whole number from 0, or null when it is not one. */
export function parseQty(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,7}$/.test(value)) return null;
  return Number(value);
}

export type RowsProblem =
  'nothing' | 'qtyInvalid' | 'qtyTooHigh' | 'restockNotAllowed' | 'duplicate';

/** First problem of the rows (with the order line it concerns), or null. Rows with quantity 0 are ignored. */
export function findRowsProblem(
  lines: readonly OrderLine[],
  rows: readonly Row[],
): { problem: RowsProblem; orderItemId?: string } | null {
  const byId = new Map(lines.map((line) => [line.id, line]));
  const taken = new Map<string, number>();
  const seen = new Set<string>();
  let any = false;
  for (const row of rows) {
    const qty = parseQty(row.qty);
    if (qty === null)
      return { problem: 'qtyInvalid', orderItemId: row.orderItemId };
    if (qty === 0) continue;
    any = true;
    const line = byId.get(row.orderItemId);
    if (!line) return { problem: 'qtyInvalid', orderItemId: row.orderItemId };
    if (row.decision === 'restock' && !isRestockable(line)) {
      return { problem: 'restockNotAllowed', orderItemId: line.id };
    }
    const key = `${line.id}/${row.decision}`;
    if (seen.has(key)) return { problem: 'duplicate', orderItemId: line.id };
    seen.add(key);
    const total = (taken.get(line.id) ?? 0) + qty;
    if (total > line.qty)
      return { problem: 'qtyTooHigh', orderItemId: line.id };
    taken.set(line.id, total);
  }
  return any ? null : { problem: 'nothing' };
}

/** What the API takes: only rows with a quantity. */
export function toItems(rows: readonly Row[]): SavedItem[] {
  return rows.flatMap((row) => {
    const qty = parseQty(row.qty);
    return qty
      ? [{ orderItemId: row.orderItemId, qty, decision: row.decision }]
      : [];
  });
}

/** "Other" makes the note required. */
export function noteRequired(reason: ReturnReason): boolean {
  return reason === 'other';
}
