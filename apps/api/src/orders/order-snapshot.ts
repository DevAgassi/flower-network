import type { VariantSummary } from '../catalog/catalog.service.js';
import { isManualAdjustment } from '../pricing/manual-adjustments.js';
import type { Quote } from '../pricing/price-calculator.service.js';
import type { orderAdjustments, orderItems, orders } from './orders.schema.js';

/** The buyer, as given at checkout. */
export interface OrderContact {
  name: string;
  phone: string;
  email?: string;
}

type OrderValues = Pick<
  typeof orders.$inferInsert,
  | 'contactName'
  | 'contactPhone'
  | 'contactEmail'
  | 'itemTotal'
  | 'adjustmentTotal'
  | 'promoTotal'
  | 'shipmentTotal'
  | 'total'
>;
type ItemValues = Omit<typeof orderItems.$inferInsert, 'orderId'>;
type AdjustmentValues = Omit<
  typeof orderAdjustments.$inferInsert,
  'orderId' | 'orderItemId' | 'shipmentId'
>;

export interface OrderRows {
  order: OrderValues;
  /** In quote order; `key` is the quote's line key. */
  items: { key: string; row: ItemValues }[];
  /**
   * `lineKey` null for an order- or shipment-level adjustment; `onShipment`
   * marks the latter (its `shipment_id` is set once the shipment exists).
   */
  adjustments: {
    lineKey: string | null;
    onShipment: boolean;
    row: AdjustmentValues;
  }[];
}

/**
 * Maps a checkout quote to the rows of a new order: the snapshot of name, SKU
 * and price per line, the applied adjustments and the totals — the same
 * numbers the cart showed. Pure.
 *
 * @throws Error when the quote cannot be stored as is (a caller bug): an
 * unpriced line or a line without its variant summary.
 */
export function buildOrderRows(input: {
  quote: Quote<string | null>;
  summaries: ReadonlyMap<string, VariantSummary>;
  /** `null` for a counter sale (POS-01). */
  contact: OrderContact | null;
  /** Names of the custom bouquet lines (POS-04), by the quote's line key. */
  bouquetNames?: ReadonlyMap<string, string>;
  /** Under which limit manual discounts were given and who allowed them (POS-06). */
  discounts?: { limitPercent: number; approvedBy: string | null };
}): OrderRows {
  const { quote, summaries, contact, bouquetNames, discounts } = input;
  if (quote.unpriced.length) {
    throw new Error(
      `Unpriced lines cannot be ordered: ${quote.unpriced.join(', ')}`,
    );
  }
  if (!quote.lines.length) throw new Error('An order needs at least one line');

  const items = quote.lines.map((line) => {
    if (line.variantId === null) {
      const name = bouquetNames?.get(line.key);
      if (name === undefined) throw new Error(`No name for line ${line.key}`);
      return {
        key: line.key,
        row: {
          kind: 'custom_bouquet' as const,
          variantId: null,
          productName: name,
          sku: null,
          qty: line.qty,
          unitPrice: line.unitPrice,
          amount: line.amount,
          adjustmentTotal: line.adjustmentTotal,
          total: line.total,
        },
      };
    }
    const summary = summaries.get(line.variantId);
    if (!summary) throw new Error(`No summary for variant ${line.variantId}`);
    return {
      key: line.key,
      row: {
        variantId: line.variantId,
        productName: summary.productName,
        sku: summary.sku,
        qty: line.qty,
        unitPrice: line.unitPrice,
        amount: line.amount,
        adjustmentTotal: line.adjustmentTotal,
        total: line.total,
      },
    };
  });

  const adjustments = quote.adjustments.map((a) => {
    return {
      lineKey: a.target.kind === 'line' ? a.target.lineKey : null,
      onShipment: a.target.kind === 'shipment',
      row: {
        sourceType: a.source,
        sourceId: a.sourceId,
        label: a.label,
        amount: a.amount,
        requestedAmount: a.requestedAmount,
        ...(isManualAdjustment(a) && {
          reason: a.reason,
          note: a.note,
          ...(a.reason !== 'florist_fee' && discounts),
        }),
      },
    };
  });

  return {
    order: {
      contactName: contact?.name ?? null,
      contactPhone: contact?.phone ?? null,
      contactEmail: contact?.email ?? null,
      itemTotal: quote.itemTotal,
      adjustmentTotal: quote.adjustmentTotal,
      promoTotal: quote.promoTotal,
      shipmentTotal: quote.shipmentTotal,
      total: quote.total,
    },
    items,
    adjustments,
  };
}
