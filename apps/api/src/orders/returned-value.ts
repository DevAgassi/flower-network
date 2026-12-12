/**
 * The money value of returned goods (PAY-03): what the customer paid for
 * the returned pieces, the upper bound of refunds with reason `return`.
 *
 * A line's `total` already holds its own discounts. Order-level adjustments
 * (a promotion on the whole order, a manual discount or charge) are not
 * spread over the lines when the order is priced, so they are shared here
 * in proportion to the line totals. Shipping is not part of the goods.
 *
 * The value is computed over **all** returned quantities of the order at
 * once and rounded down once, so refunds of several returns never drift by
 * a rounding unit: when every piece is back, the value equals the goods
 * total (`Σ line totals + order-level adjustments`) exactly. Pure.
 */

/** An order line as the value needs it. */
export interface ValuedLine {
  id: string;
  /** Pieces sold, `> 0`. */
  qty: number;
  /** Minor units, `amount + adjustment_total`, `>= 0`. */
  total: bigint;
}

/**
 * @param lines every line of the order
 * @param orderAdjustmentTotal `Σ amount` of the order's adjustments bound to
 *   neither a line nor a shipment (`<= 0` for discounts)
 * @param returnedQty pieces returned per order line id, over all received
 *   returns of the order and every decision (`not_returned` too: the
 *   customer is refunded for goods they keep after a complaint)
 */
export function returnedValue(
  lines: readonly ValuedLine[],
  orderAdjustmentTotal: bigint,
  returnedQty: ReadonlyMap<string, number>,
): bigint {
  const linesTotal = lines.reduce((sum, l) => sum + l.total, 0n);
  if (linesTotal <= 0n) return 0n;
  const goodsTotal = linesTotal + orderAdjustmentTotal;
  if (goodsTotal <= 0n) return 0n;

  // Σ total_i × q_i / qty_i as one exact fraction num / den.
  let num = 0n;
  let den = 1n;
  for (const line of lines) {
    const q = returnedQty.get(line.id) ?? 0;
    if (q === 0) continue;
    if (!Number.isInteger(q) || q < 0 || q > line.qty) {
      throw new Error(
        `Returned quantity ${q} of line ${line.id} is outside 0..${line.qty}`,
      );
    }
    const lineDen = BigInt(line.qty);
    num = num * lineDen + line.total * BigInt(q) * den;
    den *= lineDen;
  }
  for (const id of returnedQty.keys()) {
    if (!lines.some((l) => l.id === id)) {
      throw new Error(`Returned line ${id} is not a line of the order`);
    }
  }
  // × goodsTotal / linesTotal, rounded down: never refund a unit too much.
  return (num * goodsTotal) / (den * linesTotal);
}
