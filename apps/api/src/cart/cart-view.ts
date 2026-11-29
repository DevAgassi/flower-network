import type { Quote } from '../pricing/price-calculator.service.js';
import type { StoredCart } from './cart.repository.js';

/** Why a line cannot be bought as it is. */
export type CartItemIssue = 'not_available' | 'unpriced' | 'insufficient_stock';
/** Why the cart as a whole cannot go to checkout. */
export type CartIssue = 'empty' | 'location_required' | 'location_unavailable';
/** The cart's store: not chosen, an active store, or no longer one (archived). */
export type CartStore = 'none' | 'active' | 'inactive';

export interface CartItemView {
  variantId: string;
  productId: string;
  productName: string;
  sku: string;
  qty: number;
  /** Null for a line out of the totals (`not_available`, `unpriced`). */
  unitPrice: bigint | null;
  amount: bigint | null;
  total: bigint | null;
  /** Pieces the cart's store can sell now; null without an active store. */
  availableQty: number | null;
  issues: CartItemIssue[];
}

export interface CartView {
  locationId: string | null;
  expiresAt: Date;
  items: CartItemView[];
  itemTotal: bigint;
  adjustmentTotal: bigint;
  promoTotal: bigint;
  shipmentTotal: bigint;
  total: bigint;
  issues: CartIssue[];
  /** No issue on the cart or on any line. */
  checkoutReady: boolean;
}

export interface CartViewInput {
  cart: StoredCart;
  /** Storefront-visible variants among the cart's lines. */
  visible: ReadonlySet<string>;
  /** Product name and SKU of every line's variant, deleted ones included. */
  summaries: ReadonlyMap<
    string,
    { productId: string; productName: string; sku: string }
  >;
  store: CartStore;
  /** Pieces the store can sell, by variant; null when `store` is not `active`. */
  available: ReadonlyMap<string, number> | null;
  /** `PriceCalculator.quote` of the visible lines, keyed by variant id. */
  quote: Quote;
}

/**
 * The cart as the storefront shows it. Sums are the quote's, never added up
 * here (rule §8.8). A line that is no longer visible or has no price stays in
 * the list, out of the totals; a stock shortage stays in the totals.
 */
export function buildCartView(input: CartViewInput): CartView {
  const { cart, quote } = input;
  const priced = new Map(quote.lines.map((l) => [l.key, l]));
  const unpriced = new Set(quote.unpriced);

  const items = cart.items.map((item): CartItemView => {
    const summary = input.summaries.get(item.variantId);
    if (!summary) throw new Error(`No summary of variant ${item.variantId}`);
    const line = priced.get(item.variantId);
    const availableQty = input.available
      ? (input.available.get(item.variantId) ?? 0)
      : null;
    const issues: CartItemIssue[] = [];
    if (!input.visible.has(item.variantId)) issues.push('not_available');
    else if (unpriced.has(item.variantId) || !line) issues.push('unpriced');
    else if (availableQty !== null && availableQty < item.qty) {
      issues.push('insufficient_stock');
    }
    return {
      variantId: item.variantId,
      productId: summary.productId,
      productName: summary.productName,
      sku: summary.sku,
      qty: item.qty,
      unitPrice: line?.unitPrice ?? null,
      amount: line?.amount ?? null,
      total: line?.total ?? null,
      availableQty,
      issues,
    };
  });

  const issues: CartIssue[] = [];
  if (!items.length) issues.push('empty');
  if (input.store === 'none') issues.push('location_required');
  if (input.store === 'inactive') issues.push('location_unavailable');

  return {
    locationId: cart.locationId,
    expiresAt: cart.expiresAt,
    items,
    itemTotal: quote.itemTotal,
    adjustmentTotal: quote.adjustmentTotal,
    promoTotal: quote.promoTotal,
    shipmentTotal: quote.shipmentTotal,
    total: quote.total,
    issues,
    checkoutReady: !issues.length && items.every((i) => !i.issues.length),
  };
}
