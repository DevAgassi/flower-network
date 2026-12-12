import type { BatchShare } from './batch-plan.js';

/**
 * One stocked variant a sold order line took from the shelf: the whole line's
 * pieces (a kit of 3 roses sold twice took 6), and the cost basis a return of
 * those pieces books them at.
 */
export interface SaleComponent {
  variantId: string;
  /** Pieces of this variant the whole line consumed. */
  qty: number;
  /**
   * Average cost of one piece of this variant across all sale movements of
   * the order (the sum of `qty * unit_cost` of the consumed shares divided by
   * the pieces, rounded half up). Pieces of one variant sold in one order are
   * indistinguishable, so every line and every later return of the order
   * books the same unit cost.
   */
  unitCost: bigint;
  /**
   * The earliest `received_at` of the batches the order's sale of this
   * variant consumed: a returned piece is at least that old, and FIFO sells
   * or writes it off before fresher stock.
   */
  receivedAt: Date;
}

/** A consumed reservation row: the pieces of one variant one line took. */
export interface ConsumedReservation {
  sourceLineId: string;
  variantId: string;
  qty: number;
}

/** A sale movement of the order with the batch shares it consumed. */
export interface SaleMovementShares {
  variantId: string;
  shares: readonly BatchShare[];
}

/**
 * The sale basis of an order per line (`order_items.id`): which variants the
 * line consumed and at what cost. Lines are matched to variants through the
 * consumed reservations (the movements carry no line id); costs and ages come
 * from the order's sale movements per variant.
 *
 * Throws a plain `Error` when a reserved variant has no consumed shares: the
 * data is inconsistent, a bug, not a client error.
 */
export function buildSaleBasis(
  reservations: readonly ConsumedReservation[],
  movements: readonly SaleMovementShares[],
): Map<string, SaleComponent[]> {
  const perVariant = new Map<
    string,
    { qty: number; cost: bigint; receivedAt: Date }
  >();
  for (const m of movements) {
    for (const s of m.shares) {
      const entry = perVariant.get(m.variantId);
      if (!entry) {
        perVariant.set(m.variantId, {
          qty: s.qty,
          cost: BigInt(s.qty) * s.unitCost,
          receivedAt: s.receivedAt,
        });
        continue;
      }
      entry.qty += s.qty;
      entry.cost += BigInt(s.qty) * s.unitCost;
      if (s.receivedAt < entry.receivedAt) entry.receivedAt = s.receivedAt;
    }
  }

  const result = new Map<string, SaleComponent[]>();
  for (const r of reservations) {
    const variant = perVariant.get(r.variantId);
    if (!variant || variant.qty <= 0) {
      throw new Error(
        `No sale shares of variant ${r.variantId} for line ${r.sourceLineId}`,
      );
    }
    const list = result.get(r.sourceLineId) ?? [];
    const existing = list.find((c) => c.variantId === r.variantId);
    if (existing) {
      existing.qty += r.qty;
    } else {
      const qty = BigInt(variant.qty);
      list.push({
        variantId: r.variantId,
        qty: r.qty,
        unitCost: (2n * variant.cost + qty) / (2n * qty),
        receivedAt: variant.receivedAt,
      });
    }
    result.set(r.sourceLineId, list);
  }
  return result;
}
