import { roundCash } from '@flower/i18n';
import { parseCost } from '#/documents/money';
import {
  type BouquetComponent,
  type BouquetDraft,
  MAX_BOUQUETS,
  bouquetTotal,
  clampBouquetQty,
  isDraftReady,
} from './bouquet';
import { type Discount, discountBody } from './discount';

/**
 * Mirrors `MAX_POS_LINES` and `MAX_POS_QTY` of apps/api/src/pos/pos.contract.ts;
 * the 100 lines are lines and bouquets together.
 */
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

/** A catalog variant on the ticket. */
export interface VariantLine {
  kind: 'variant';
  /** Key of the line; the variant id for a catalog line. */
  id: string;
  variantId: string;
  productName: string;
  label: string[];
  sku: string;
  /** Minor units. */
  unitPrice: bigint;
  qty: number;
  /** What the store can sell, as of the last search or stock answer. */
  availableQty: number;
  discount?: Discount;
}

/** A custom bouquet on the ticket (POS-04): a name and its components, no variant. */
export interface BouquetLine {
  kind: 'bouquet';
  /** Key of the line, made when the bouquet is added. */
  id: string;
  name: string;
  /** Number of such bouquets. */
  qty: number;
  components: readonly BouquetComponent[];
  /** The florist's work on one bouquet, minor units. */
  fee?: bigint;
  discount?: Discount;
}

export type TicketLine = VariantLine | BouquetLine;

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
  const existing = lines.find(
    (line): line is VariantLine =>
      line.kind === 'variant' && line.variantId === product.variantId,
  );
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
      kind: 'variant',
      id: product.variantId,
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

/**
 * Changes the qty of a line by `delta`: a catalog line stays between 1 and the
 * available quantity, a bouquet line between 1 and the bouquet limit.
 */
export function changeQty(
  lines: readonly TicketLine[],
  id: string,
  delta: number,
): readonly TicketLine[] {
  return lines.map((line) => {
    if (line.id !== id) return line;
    const qty =
      line.kind === 'bouquet'
        ? clampBouquetQty(line.qty + delta)
        : Math.max(1, Math.min(line.qty + delta, maxQty(line.availableQty)));
    return qty === line.qty ? line : { ...line, qty };
  });
}

export function removeLine(
  lines: readonly TicketLine[],
  id: string,
): readonly TicketLine[] {
  return lines.filter((line) => line.id !== id);
}

/** Bouquet lines among the lines. */
function bouquetsOf(lines: readonly TicketLine[]): BouquetLine[] {
  return lines.filter((line): line is BouquetLine => line.kind === 'bouquet');
}

/**
 * Puts a finished bouquet on the ticket as a new line. Nothing is added (the
 * same array comes back) for a draft that is not ready, at 20 bouquets or at
 * 100 lines and bouquets together.
 */
export function addBouquet(
  lines: readonly TicketLine[],
  id: string,
  draft: BouquetDraft,
): readonly TicketLine[] {
  if (
    !isDraftReady(draft) ||
    lines.length >= MAX_TICKET_LINES ||
    bouquetsOf(lines).length >= MAX_BOUQUETS
  ) {
    return lines;
  }
  return [
    ...lines,
    {
      kind: 'bouquet',
      id,
      name: draft.name.trim(),
      qty: clampBouquetQty(draft.qty),
      components: draft.components,
      fee: draft.fee,
    },
  ];
}

/** Replaces the bouquet line `id` with an edited draft; same array for a draft not ready. */
export function replaceBouquet(
  lines: readonly TicketLine[],
  id: string,
  draft: BouquetDraft,
): readonly TicketLine[] {
  if (!isDraftReady(draft)) return lines;
  return lines.map((line) =>
    line.kind === 'bouquet' && line.id === id
      ? {
          ...line,
          name: draft.name.trim(),
          qty: clampBouquetQty(draft.qty),
          components: draft.components,
          fee: draft.fee,
        }
      : line,
  );
}

/** Sets or, with `undefined`, removes the discount of the line `id`. */
export function setLineDiscount(
  lines: readonly TicketLine[],
  id: string,
  discount: Discount | undefined,
): readonly TicketLine[] {
  return lines.map((line) => (line.id === id ? { ...line, discount } : line));
}

/** What each variant of the ticket is asked for: catalog lines plus bouquet components × bouquets. */
export function demandByVariant(
  lines: readonly TicketLine[],
): Map<string, number> {
  const demand = new Map<string, number>();
  const add = (variantId: string, qty: number) =>
    demand.set(variantId, (demand.get(variantId) ?? 0) + qty);
  for (const line of lines) {
    if (line.kind === 'variant') add(line.variantId, line.qty);
    else for (const c of line.components) add(c.variantId, c.qty * line.qty);
  }
  return demand;
}

/** Every variant on the ticket with its name, SKU and the lowest availability known for it. */
function variantsOnTicket(lines: readonly TicketLine[]) {
  const known = new Map<
    string,
    {
      variantId: string;
      productName: string;
      sku: string;
      availableQty: number;
    }
  >();
  const note = (v: {
    variantId: string;
    productName: string;
    sku: string;
    availableQty: number;
  }) => {
    const seen = known.get(v.variantId);
    known.set(v.variantId, {
      variantId: v.variantId,
      productName: v.productName,
      sku: v.sku,
      availableQty: seen
        ? Math.min(seen.availableQty, v.availableQty)
        : v.availableQty,
    });
  };
  for (const line of lines) {
    if (line.kind === 'variant') note(line);
    else for (const c of line.components) note(c);
  }
  return known;
}

/** Variants of the ticket (lines and bouquet components) to name them in an error. */
export function namedVariants(lines: readonly TicketLine[]) {
  return [...variantsOnTicket(lines).values()];
}

/** Sets what the store can sell for the given variants, in lines and in bouquet components (from a stock conflict). */
export function setAvailability(
  lines: readonly TicketLine[],
  available: ReadonlyMap<string, number>,
): readonly TicketLine[] {
  return lines.map((line) => {
    if (line.kind === 'variant') {
      const qty = available.get(line.variantId);
      return qty === undefined ? line : { ...line, availableQty: qty };
    }
    return {
      ...line,
      components: line.components.map((c) => {
        const qty = available.get(c.variantId);
        return qty === undefined ? c : { ...c, availableQty: qty };
      }),
    };
  });
}

/**
 * The variants of the ticket that a stock conflict names: the line or the
 * bouquet components to mark as short. Ids not on the ticket are ignored.
 */
export function shortVariantIds(
  lines: readonly TicketLine[],
  shortages: readonly { variantId?: string }[],
): Set<string> {
  const onTicket = variantsOnTicket(lines);
  return new Set(
    shortages.flatMap((s) =>
      s.variantId && onTicket.has(s.variantId) ? [s.variantId] : [],
    ),
  );
}

/** A variant the ticket asks for more of than the store can sell. */
export interface OverAvailable {
  variantId: string;
  productName: string;
  sku: string;
  availableQty: number;
  requested: number;
}

/**
 * Variants whose demand over the lines and the bouquet components together is
 * above what the store can sell: the sale cannot go through.
 */
export function overAvailable(lines: readonly TicketLine[]): OverAvailable[] {
  const demand = demandByVariant(lines);
  return namedVariants(lines).flatMap((v) => {
    const requested = demand.get(v.variantId) ?? 0;
    return requested > v.availableQty ? [{ ...v, requested }] : [];
  });
}

/** The line at catalog prices, without its fee and discount (the API prices those). */
export function lineTotal(line: TicketLine): bigint {
  return line.kind === 'bouquet'
    ? bouquetTotal(line)
    : line.unitPrice * BigInt(line.qty);
}

/** What changes the price of the ticket as a whole (POS-06); the API takes one of the two. */
export interface TicketPricing {
  discount?: Discount;
  couponCode?: string;
}

/** The ticket as `POST /pos/quote` and `POST /pos/sales` take it. */
export function saleBody(
  lines: readonly TicketLine[],
  pricing: TicketPricing = {},
) {
  return {
    lines: lines.flatMap((line) =>
      line.kind === 'variant'
        ? [
            {
              variantId: line.variantId,
              qty: line.qty,
              ...(line.discount && { discount: discountBody(line.discount) }),
            },
          ]
        : [],
    ),
    bouquets: bouquetsOf(lines).map((line) => ({
      name: line.name,
      qty: line.qty,
      components: line.components.map(({ variantId, qty }) => ({
        variantId,
        qty,
      })),
      ...(line.fee !== undefined && { fee: line.fee.toString() }),
      ...(line.discount && { discount: discountBody(line.discount) }),
    })),
    ...(pricing.discount && { discount: discountBody(pricing.discount) }),
    ...(pricing.couponCode !== undefined && { couponCode: pricing.couponCode }),
  };
}

/** A manual discount is on the ticket or on one of its lines: a promo code does not go with it. */
export function hasDiscount(
  lines: readonly TicketLine[],
  pricing: TicketPricing,
): boolean {
  return (
    pricing.discount !== undefined ||
    lines.some((line) => line.discount !== undefined)
  );
}

/** The ticket differs from catalog prices: only the API knows its total. */
export function needsQuote(
  lines: readonly TicketLine[],
  pricing: TicketPricing,
): boolean {
  return (
    lines.length > 0 &&
    (hasDiscount(lines, pricing) ||
      pricing.couponCode !== undefined ||
      lines.some((line) => line.kind === 'bouquet' && line.fee !== undefined))
  );
}

/** The quoted line of every ticket line: the API answers catalog lines and bouquets apart, each in the order sent. */
export function quotedLines<Q>(
  lines: readonly TicketLine[],
  quote: { lines: readonly Q[]; bouquets: readonly Q[] },
): Map<string, Q> {
  const byId = new Map<string, Q>();
  const next = { variant: 0, bouquet: 0 };
  for (const line of lines) {
    const quoted = (line.kind === 'variant' ? quote.lines : quote.bouquets)[
      next[line.kind]++
    ];
    if (quoted) byId.set(line.id, quoted);
  }
  return byId;
}

/** Sum of unit price × qty in minor units; bigint, never a JS number. */
export function ticketTotal(lines: readonly TicketLine[]): bigint {
  return lines.reduce((sum, line) => sum + lineTotal(line), 0n);
}

/**
 * What the customer pays for `total` with `method`: cash is rounded to the
 * step of the open shift (null = no rounding), a card pays the exact total.
 */
export function cashDueOf(
  total: bigint,
  method: 'pos_cash' | 'pos_card',
  step: number | null,
): bigint {
  return method === 'pos_cash' ? roundCash(total, step) : total;
}

export type Change =
  /** Nothing typed: no change is shown. */
  | { status: 'empty' }
  | { status: 'invalid' }
  /** The customer gave less than the total. */
  | { status: 'short'; shortBy: bigint }
  | { status: 'ok'; change: bigint };

/** What to hand back for the "received" text of a cash sale (screen only); `total` is the cash due. */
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
