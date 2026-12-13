import { z } from 'zod';

/**
 * A line of a sale or return receipt (FSC-01): goods or delivery with the
 * part of the receipt amount that falls on it.
 */
export interface ReceiptLine {
  kind: 'item' | 'shipping';
  /** The order line's product name (or bouquet name); empty for delivery. */
  name: string;
  sku: string | null;
  /** Pieces described by the line; 1 for delivery. */
  quantity: number;
  /** Minor units, >= 0; the lines of a receipt add up to its amount. */
  amount: bigint;
}

/**
 * What a line cost the customer, before it is matched to a receipt amount:
 * `numerator / denominator` minor units. A whole order line is `total / 1`;
 * `k` of its `qty` pieces are `total × k / qty`, kept as a fraction so
 * nothing is rounded before the allocation.
 */
export interface ReceiptLineSource {
  kind: 'item' | 'shipping';
  name: string;
  sku: string | null;
  quantity: number;
  numerator: bigint;
  denominator: bigint;
}

const gcd = (a: bigint, b: bigint): bigint => {
  let x = a;
  let y = b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
};

/**
 * Shares `amount` over the lines in proportion to what each cost the
 * customer, so the receipt follows the money (FSC-01): a sale of the whole
 * order gets the order's real line totals, a partial refund the same
 * proportions, and order-level discounts are spread like in `returnedValue`.
 *
 * Largest remainder: every line gets the floor of its exact share, and the
 * minor units left over go one each to the lines with the largest
 * remainders (ties: the earlier line). The amounts add up to `amount`
 * exactly and no line is off by more than one minor unit.
 *
 * Lines that cost nothing keep amount 0: a free item is still on the
 * receipt, a free delivery is dropped. When every line costs nothing but the
 * amount is positive, the item lines share it equally.
 *
 * Throws on a negative amount or value, a non-positive denominator or
 * quantity, and on a positive amount without item lines: these are bugs of
 * the caller.
 */
export function allocateReceiptLines(
  amount: bigint,
  sources: readonly ReceiptLineSource[],
): ReceiptLine[] {
  if (amount < 0n) throw new Error('Receipt amount must not be negative');
  for (const source of sources) {
    if (source.numerator < 0n) {
      throw new Error('Receipt line value must not be negative');
    }
    if (source.denominator <= 0n) {
      throw new Error('Receipt line denominator must be positive');
    }
    if (!Number.isInteger(source.quantity) || source.quantity <= 0) {
      throw new Error('Receipt line quantity must be a positive integer');
    }
  }
  // Common denominator: weights become integers in the same unit.
  const common = sources.reduce(
    (acc, s) => (acc / gcd(acc, s.denominator)) * s.denominator,
    1n,
  );
  let weights = sources.map((s) => s.numerator * (common / s.denominator));
  let total = weights.reduce((acc, w) => acc + w, 0n);
  if (total === 0n && amount > 0n) {
    // Money for goods that cost nothing (an order-level surcharge on free
    // lines): the sale must not fail, so the items share it equally.
    weights = sources.map((s) => (s.kind === 'item' ? 1n : 0n));
    total = weights.reduce((acc, w) => acc + w, 0n);
    if (total === 0n) {
      throw new Error('Cannot share a receipt amount without item lines');
    }
  }

  const amounts = weights.map((w) =>
    total === 0n ? 0n : (amount * w) / total,
  );
  let left = amount - amounts.reduce((acc, a) => acc + a, 0n);
  if (left > 0n) {
    const order = weights
      .map((w, index) => ({ index, remainder: (amount * w) % total }))
      .sort((a, b) =>
        a.remainder === b.remainder
          ? a.index - b.index
          : a.remainder > b.remainder
            ? -1
            : 1,
      );
    // `left` is below the number of lines with a remainder, so one pass is enough.
    for (const { index } of order) {
      if (left === 0n) break;
      amounts[index] += 1n;
      left -= 1n;
    }
  }

  return sources.flatMap((s, index) =>
    s.kind === 'shipping' && weights[index] === 0n
      ? []
      : [
          {
            kind: s.kind,
            name: s.name,
            sku: s.sku,
            quantity: s.quantity,
            amount: amounts[index],
          },
        ],
  );
}

/** A receipt line as stored in `fiscal_documents.payload` (jsonb has no bigint). */
export const storedReceiptLineSchema = z.object({
  kind: z.enum(['item', 'shipping']),
  name: z.string(),
  sku: z.string().nullable(),
  quantity: z.number().int().positive(),
  amount: z.string().regex(/^\d+$/),
});

export type StoredReceiptLine = z.infer<typeof storedReceiptLineSchema>;

export const toStoredLines = (
  lines: readonly ReceiptLine[],
): StoredReceiptLine[] =>
  lines.map((line) => ({ ...line, amount: line.amount.toString() }));

export const fromStoredLines = (
  lines: readonly StoredReceiptLine[],
): ReceiptLine[] =>
  lines.map((line) => ({ ...line, amount: BigInt(line.amount) }));
