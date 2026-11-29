import type { VariantSummary } from '../catalog/catalog.service.js';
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
  'orderId' | 'orderItemId'
>;

export interface OrderRows {
  order: OrderValues;
  /** In quote order; `key` is the quote's line key. */
  items: { key: string; row: ItemValues }[];
  /** `lineKey` null for an order-level adjustment. */
  adjustments: { lineKey: string | null; row: AdjustmentValues }[];
}

/**
 * Maps a checkout quote to the rows of a new order: the snapshot of name, SKU
 * and price per line, the applied adjustments and the totals — the same
 * numbers the cart showed. Pure.
 *
 * @throws Error when the quote cannot be stored as is (a caller bug): an
 * unpriced line, a line without its variant summary, or a shipment-level
 * adjustment before shipments exist (FUL-01).
 */
export function buildOrderRows(input: {
  quote: Quote;
  summaries: ReadonlyMap<string, VariantSummary>;
  contact: OrderContact;
}): OrderRows {
  const { quote, summaries, contact } = input;
  if (quote.unpriced.length) {
    throw new Error(
      `Unpriced lines cannot be ordered: ${quote.unpriced.join(', ')}`,
    );
  }
  if (!quote.lines.length) throw new Error('An order needs at least one line');

  const items = quote.lines.map((line) => {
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
    if (a.target.kind === 'shipment') {
      throw new Error('Shipment adjustments need shipments (FUL-01)');
    }
    return {
      lineKey: a.target.kind === 'line' ? a.target.lineKey : null,
      row: {
        sourceType: a.source,
        sourceId: a.sourceId,
        label: a.label,
        amount: a.amount,
      },
    };
  });

  return {
    order: {
      contactName: contact.name,
      contactPhone: contact.phone,
      contactEmail: contact.email ?? null,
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
