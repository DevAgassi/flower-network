/**
 * The one place that turns lines and adjustments into money totals
 * (docs/modules/pricing/calculator.md). Pure: no I/O, no clock, no rounding — every
 * input is an integer in minor units of the network currency, so the cart and
 * the order get identical numbers for identical input.
 */

/** Largest value of a PostgreSQL `bigint` column. */
export const PG_BIGINT_MAX = 9_223_372_036_854_775_807n;

/** Where an adjustment comes from; the same values as `order_adjustments.source_type`. */
export type AdjustmentSource = 'promotion' | 'shipping' | 'manual';

/** What an adjustment changes: one line, the whole order or the shipment. */
export type AdjustmentTarget =
  { kind: 'line'; lineKey: string } | { kind: 'order' } | { kind: 'shipment' };

/** A line with its unit price already resolved. */
export interface PricedLine<V extends string | null = string> {
  /** Caller's id of the line (cart item id, order item id); unique in one input. */
  key: string;
  /** `null` only for a custom bouquet line (POS-04), which has no variant. */
  variantId: V;
  /** Positive integer. */
  qty: number;
  /** Selling price of one piece, `> 0`. */
  unitPrice: bigint;
}

/**
 * A signed change to a sum: negative is a discount, positive a charge.
 * `promotion` must be negative, `shipping` (the delivery cost) must be `≥ 0`
 * and target the shipment, `manual` must not be zero.
 */
export interface AdjustmentInput {
  source: AdjustmentSource;
  /** Id of the promotion, shipping rate… that produced it, if any. */
  sourceId: string | null;
  label: string;
  target: AdjustmentTarget;
  amount: bigint;
}

export interface PriceInput<V extends string | null = string> {
  lines: readonly PricedLine<V>[];
  adjustments: readonly AdjustmentInput[];
}

export interface LineBreakdown<
  V extends string | null = string,
> extends PricedLine<V> {
  /** `unitPrice × qty`. */
  amount: bigint;
  /** Applied adjustments targeting this line. */
  adjustmentTotal: bigint;
  /** `amount + adjustmentTotal`, `≥ 0`. */
  total: bigint;
}

/** An adjustment as applied: `amount` may be smaller than requested after clamping. */
export interface AppliedAdjustment extends AdjustmentInput {
  /** The amount the caller asked for. */
  requestedAmount: bigint;
}

export interface PriceBreakdown<V extends string | null = string> {
  /** In input order. */
  lines: LineBreakdown<V>[];
  /** In input order; `amount` is the applied amount (possibly 0). */
  adjustments: AppliedAdjustment[];
  /** `Σ line amount`. */
  itemTotal: bigint;
  /** `Σ shipping adjustments`: the delivery cost before shipping discounts. */
  shipmentTotal: bigint;
  /** `Σ applied promotion adjustments` on every level, `≤ 0`. */
  promoTotal: bigint;
  /** `Σ applied non-shipping adjustments` (promotion + manual). */
  adjustmentTotal: bigint;
  /** `itemTotal + shipmentTotal + adjustmentTotal`, `≥ 0`. */
  total: bigint;
}

/**
 * Applies the adjustments and sums everything up.
 *
 * Clamping: a discount never takes a line, the order or the shipment below
 * zero; the applied part is returned. Lines go first; the order's base is
 * the sum of line totals after their discounts and never includes the
 * delivery fee; the shipment's base is its own charges. Within one target,
 * charges are added first, then discounts are applied in input order.
 *
 * @throws Error on impossible input (a caller bug, not a user error).
 */
export function calculatePrice<V extends string | null = string>(
  input: PriceInput<V>,
): PriceBreakdown<V> {
  const lineIndex = validateLines(input.lines);
  validateAdjustments(input.adjustments, lineIndex);

  const applied = input.adjustments.map((a) => a.amount);
  const byLine = new Map<string, number[]>();
  const onOrder: number[] = [];
  const onShipment: number[] = [];
  input.adjustments.forEach((a, i) => {
    if (a.target.kind === 'order') onOrder.push(i);
    else if (a.target.kind === 'shipment') onShipment.push(i);
    else {
      const list = byLine.get(a.target.lineKey);
      if (list) list.push(i);
      else byLine.set(a.target.lineKey, [i]);
    }
  });

  const apply = (base: bigint, indices: readonly number[], what: string) => {
    let remaining = base;
    for (const i of indices) {
      const amount = input.adjustments[i]!.amount;
      if (amount > 0n) remaining += amount;
    }
    assertBigint(remaining, what);
    for (const i of indices) {
      const amount = input.adjustments[i]!.amount;
      if (amount >= 0n) continue;
      const take = -amount > remaining ? -remaining : amount;
      applied[i] = take;
      remaining += take;
    }
    return remaining;
  };

  let itemTotal = 0n;
  let linesAfter = 0n;
  const lines = input.lines.map((line): LineBreakdown<V> => {
    const amount = line.unitPrice * BigInt(line.qty);
    assertBigint(amount, `line ${line.key}`);
    const total = apply(amount, byLine.get(line.key) ?? [], `line ${line.key}`);
    itemTotal += amount;
    linesAfter += total;
    return { ...line, amount, adjustmentTotal: total - amount, total };
  });
  assertBigint(itemTotal, 'item total');

  const orderRest = apply(linesAfter, onOrder, 'order');
  const shipmentRest = apply(0n, onShipment, 'shipment');

  let shipmentTotal = 0n;
  let promoTotal = 0n;
  let adjustmentTotal = 0n;
  const adjustments = input.adjustments.map((a, i): AppliedAdjustment => {
    const amount = applied[i]!;
    if (a.source === 'shipping') shipmentTotal += amount;
    else adjustmentTotal += amount;
    if (a.source === 'promotion') promoTotal += amount;
    return { ...a, target: { ...a.target }, amount, requestedAmount: a.amount };
  });

  const total = itemTotal + shipmentTotal + adjustmentTotal;
  // Same sum computed two ways; a mismatch means the rules above are broken.
  if (total !== orderRest + shipmentRest) {
    throw new Error(
      `Price calculation is inconsistent: ${total} vs ${orderRest + shipmentRest}`,
    );
  }
  assertBigint(total, 'total');

  return {
    lines,
    adjustments,
    itemTotal,
    shipmentTotal,
    promoTotal,
    adjustmentTotal,
    total,
  };
}

function validateLines(
  lines: readonly PricedLine<string | null>[],
): Set<string> {
  const keys = new Set<string>();
  for (const line of lines) {
    if (!line.key) throw new Error('A price line needs a key');
    if (keys.has(line.key)) {
      throw new Error(`Duplicate price line key: ${line.key}`);
    }
    keys.add(line.key);
    if (!Number.isSafeInteger(line.qty) || line.qty <= 0) {
      throw new Error(`Line ${line.key}: qty must be a positive integer`);
    }
    if (typeof line.unitPrice !== 'bigint' || line.unitPrice <= 0n) {
      throw new Error(`Line ${line.key}: unit price must be a positive bigint`);
    }
  }
  return keys;
}

function validateAdjustments(
  adjustments: readonly AdjustmentInput[],
  lineKeys: ReadonlySet<string>,
): void {
  adjustments.forEach((a, i) => {
    const name = `Adjustment ${i} (${a.source})`;
    if (typeof a.amount !== 'bigint') {
      throw new Error(`${name}: amount must be a bigint`);
    }
    if (!a.label?.trim()) throw new Error(`${name}: label is required`);
    if (a.target.kind === 'line' && !lineKeys.has(a.target.lineKey)) {
      throw new Error(`${name}: unknown line ${a.target.lineKey}`);
    }
    switch (a.source) {
      case 'promotion':
        if (a.amount >= 0n) throw new Error(`${name}: must be negative`);
        break;
      case 'shipping':
        if (a.target.kind !== 'shipment') {
          throw new Error(`${name}: must target the shipment`);
        }
        if (a.amount < 0n) throw new Error(`${name}: must not be negative`);
        break;
      case 'manual':
        if (a.amount === 0n) throw new Error(`${name}: must not be zero`);
        break;
      default:
        throw new Error(`${name}: unknown source`);
    }
  });
}

function assertBigint(value: bigint, what: string): void {
  if (value > PG_BIGINT_MAX) {
    throw new Error(`${what}: sum exceeds the bigint limit`);
  }
}
