import { parseCost } from '#/documents/money';

/** Mirrors `MAX_POS_LINES` and `MAX_POS_QTY` of apps/api/src/pos/pos.contract.ts. */
export const MAX_TICKET_LINES = 100;
export const MAX_LINE_QTY = 1000;

/** A product the counter can sell, as the search lists it (money still a string). */
export interface PosProductLike {
  variantId: string;
  productName: string;
  label: string[];
  sku: string;
  unitPrice: string;
  availableQty: number;
}

export interface TicketLine {
  variantId: string;
  productName: string;
  label: string[];
  sku: string;
  /** Minor units. */
  unitPrice: bigint;
  qty: number;
  /** What the store can sell, as of the last search or stock answer. */
  availableQty: number;
}

/** The most pieces of a line the cashier may put on the ticket. */
function maxQty(availableQty: number): number {
  return Math.min(availableQty, MAX_LINE_QTY);
}

/**
 * One more piece of the product: a new line, or +1 on its line. Never above the
 * available quantity, and never past the line limit; the same array comes back
 * when nothing can be added.
 */
export function addToTicket(
  lines: readonly TicketLine[],
  product: PosProductLike,
): readonly TicketLine[] {
  const existing = lines.find((line) => line.variantId === product.variantId);
  if (existing) {
    // The fresher availability from the search wins.
    const availableQty = product.availableQty;
    if (existing.qty + 1 > maxQty(availableQty)) {
      return existing.availableQty === availableQty
        ? lines
        : lines.map((line) =>
            line === existing ? { ...line, availableQty } : line,
          );
    }
    return lines.map((line) =>
      line === existing ? { ...line, qty: line.qty + 1, availableQty } : line,
    );
  }
  if (lines.length >= MAX_TICKET_LINES || maxQty(product.availableQty) < 1) {
    return lines;
  }
  return [
    ...lines,
    {
      variantId: product.variantId,
      productName: product.productName,
      label: product.label,
      sku: product.sku,
      unitPrice: BigInt(product.unitPrice),
      qty: 1,
      availableQty: product.availableQty,
    },
  ];
}

/** Changes the qty of a line by `delta`, kept between 1 and the available quantity. */
export function changeQty(
  lines: readonly TicketLine[],
  variantId: string,
  delta: number,
): readonly TicketLine[] {
  return lines.map((line) => {
    if (line.variantId !== variantId) return line;
    const qty = Math.max(
      1,
      Math.min(line.qty + delta, maxQty(line.availableQty)),
    );
    return qty === line.qty ? line : { ...line, qty };
  });
}

export function removeLine(
  lines: readonly TicketLine[],
  variantId: string,
): readonly TicketLine[] {
  return lines.filter((line) => line.variantId !== variantId);
}

/** Sets what the store can sell for the given variants (from a stock conflict). */
export function setAvailability(
  lines: readonly TicketLine[],
  available: ReadonlyMap<string, number>,
): readonly TicketLine[] {
  return lines.map((line) => {
    const qty = available.get(line.variantId);
    return qty === undefined ? line : { ...line, availableQty: qty };
  });
}

/** Lines that ask for more than the store can sell: the sale cannot go through. */
export function overAvailable(lines: readonly TicketLine[]): TicketLine[] {
  return lines.filter((line) => line.qty > line.availableQty);
}

export function lineTotal(line: TicketLine): bigint {
  return line.unitPrice * BigInt(line.qty);
}

/** Sum of unit price × qty in minor units; bigint, never a JS number. */
export function ticketTotal(lines: readonly TicketLine[]): bigint {
  return lines.reduce((sum, line) => sum + lineTotal(line), 0n);
}

export type Change =
  /** Nothing typed: no change is shown. */
  | { status: 'empty' }
  | { status: 'invalid' }
  /** The customer gave less than the total. */
  | { status: 'short'; shortBy: bigint }
  | { status: 'ok'; change: bigint };

/** What to hand back for the "received" text of a cash sale (screen only). */
export function changeDue(
  total: bigint,
  receivedText: string,
  currency: string,
): Change {
  if (receivedText.trim() === '') return { status: 'empty' };
  const parsed = parseCost(receivedText, currency);
  if (!parsed.ok) return { status: 'invalid' };
  if (parsed.amount < total) {
    return { status: 'short', shortBy: total - parsed.amount };
  }
  return { status: 'ok', change: parsed.amount - total };
}
