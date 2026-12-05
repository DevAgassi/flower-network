import {
  type AdjustmentInput,
  type AdjustmentSource,
  type AdjustmentTarget,
  calculatePrice,
} from '../pricing/price-calculation.js';

export interface TotalsItem {
  id: string;
  /** Null for a custom bouquet line (POS-04). */
  variantId: string | null;
  qty: number;
  /** The snapshot price, never the current catalog price. */
  unitPrice: bigint;
}

export interface TotalsAdjustment {
  id: string;
  orderItemId: string | null;
  shipmentId: string | null;
  sourceType: AdjustmentSource;
  sourceId: string | null;
  label: string;
  /** What the source asked for; the applied amount is recomputed. */
  requestedAmount: bigint;
}

export interface RecalculatedOrder {
  /** Keyed by order item id. */
  items: Map<
    string,
    { amount: bigint; adjustmentTotal: bigint; total: bigint }
  >;
  /** Applied amount, keyed by adjustment id. */
  adjustments: Map<string, bigint>;
  order: {
    itemTotal: bigint;
    adjustmentTotal: bigint;
    promoTotal: bigint;
    shipmentTotal: bigint;
    total: bigint;
  };
}

/**
 * Recomputes every stored amount of an order from its rows (rule §8.8): the
 * lines at their snapshot prices and the adjustments at the amount they
 * requested, so a discount clamped earlier grows back when the base grows.
 * Pure. `adjustments` must be in application order (id order).
 */
export function recalculateOrder(
  items: readonly TotalsItem[],
  adjustments: readonly TotalsAdjustment[],
): RecalculatedOrder {
  const result = calculatePrice({
    lines: items.map((i) => ({
      key: i.id,
      variantId: i.variantId,
      qty: i.qty,
      unitPrice: i.unitPrice,
    })),
    adjustments: adjustments.map((a): AdjustmentInput => ({
      source: a.sourceType,
      sourceId: a.sourceId,
      label: a.label,
      target: targetOf(a),
      amount: a.requestedAmount,
    })),
  });
  return {
    items: new Map(
      result.lines.map((l) => [
        l.key,
        {
          amount: l.amount,
          adjustmentTotal: l.adjustmentTotal,
          total: l.total,
        },
      ]),
    ),
    adjustments: new Map(
      result.adjustments.map((a, i) => [adjustments[i]!.id, a.amount]),
    ),
    order: {
      itemTotal: result.itemTotal,
      adjustmentTotal: result.adjustmentTotal,
      promoTotal: result.promoTotal,
      shipmentTotal: result.shipmentTotal,
      total: result.total,
    },
  };
}

function targetOf(a: TotalsAdjustment): AdjustmentTarget {
  if (a.orderItemId) return { kind: 'line', lineKey: a.orderItemId };
  if (a.shipmentId) return { kind: 'shipment' };
  return { kind: 'order' };
}
