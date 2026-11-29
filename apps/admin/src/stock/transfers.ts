/** Pure helpers of the stock transfer screens. */

/** Pieces that did not arrive: sent minus received (never negative). */
export function missingQty(sent: number, received: number): number {
  return Math.max(0, sent - received);
}

/** Text of a "received" input → whole number from 0 to the sent quantity, or null when it is not one. */
export function parseReceived(text: string, sent: number): number | null {
  const value = text.trim();
  if (!/^\d{1,7}$/.test(value)) return null;
  const qty = Number(value);
  return qty <= sent ? qty : null;
}

export interface ReceiveLine {
  variantId: string;
  sku: string;
  productName: string;
  qtySent: number;
  qtyReceived: number;
}

/** Lines with missing pieces, for the confirm of a receipt. */
export function missingLines(
  lines: readonly ReceiveLine[],
): (ReceiveLine & { missing: number })[] {
  return lines.flatMap((line) => {
    const missing = missingQty(line.qtySent, line.qtyReceived);
    return missing > 0 ? [{ ...line, missing }] : [];
  });
}
