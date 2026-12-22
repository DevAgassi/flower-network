import { createHash } from 'node:crypto';
import type { Quote } from '../pricing/price-calculator.service.js';
import type { PromotionReason } from '../pricing/promotion-engine.js';
import type { PromotionCheck } from '../pricing/promotions.service.js';
import type { StoredCart } from './cart.repository.js';

/** Why a line cannot be bought as it is. */
export type CartItemIssue = 'not_available' | 'unpriced' | 'insufficient_stock';
/** Why the cart as a whole cannot go to checkout. */
export type CartIssue =
  | 'empty'
  | 'location_required'
  | 'location_unavailable'
  | 'coupon_not_applicable';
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

/** The coupon code on the cart and whether it applies now (PRI-02). */
export interface CartCouponView {
  code: string;
  status: 'applied' | 'not_applicable';
  reason: PromotionReason | null;
  /** The promotion takes the delivery cost (shown once delivery is chosen). */
  freeShipping: boolean;
}

/** An applied promotion adjustment on a line or on the order. */
export interface CartAdjustmentView {
  label: string;
  /** Applied amount, negative. */
  amount: bigint;
  target: 'line' | 'order';
  variantId: string | null;
}

export interface CartView {
  id: string;
  /** Fingerprint of what the customer agrees to by ordering (`cartRevision`). */
  revision: string;
  locationId: string | null;
  expiresAt: Date;
  items: CartItemView[];
  itemTotal: bigint;
  adjustmentTotal: bigint;
  promoTotal: bigint;
  adjustments: CartAdjustmentView[];
  coupon: CartCouponView | null;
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
  /** The cart's coupon evaluated on the lines; null without a coupon. */
  promotion?: PromotionCheck | null;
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
  const promotion = input.promotion ?? null;
  const coupon = promotion ? couponView(promotion) : null;
  if (coupon?.status === 'not_applicable') issues.push('coupon_not_applicable');

  return {
    id: cart.id,
    revision: cartRevision({
      locationId: cart.locationId,
      items,
      coupon,
      total: quote.total,
    }),
    locationId: cart.locationId,
    expiresAt: cart.expiresAt,
    items,
    itemTotal: quote.itemTotal,
    adjustmentTotal: quote.adjustmentTotal,
    promoTotal: quote.promoTotal,
    adjustments: quote.adjustments.flatMap((a): CartAdjustmentView[] =>
      a.source === 'promotion' && a.target.kind !== 'shipment'
        ? [
            {
              label: a.label,
              amount: a.amount,
              target: a.target.kind,
              variantId: a.target.kind === 'line' ? a.target.lineKey : null,
            },
          ]
        : [],
    ),
    coupon,
    shipmentTotal: quote.shipmentTotal,
    total: quote.total,
    issues,
    checkoutReady: !issues.length && items.every((i) => !i.issues.length),
  };
}

/**
 * A short fingerprint of the store, the lines with their prices, the coupon
 * and the total (IAM-07). Placing the order sends it back: a different one
 * means the cart changed after the customer last saw it, for example on
 * another device. Names, stock and the expiry are left out: they change
 * nothing the customer pays for or gets.
 */
export function cartRevision(
  cart: Pick<CartView, 'locationId' | 'coupon' | 'total'> & {
    items: readonly Pick<
      CartItemView,
      'variantId' | 'qty' | 'unitPrice' | 'total'
    >[];
  },
): string {
  const money = (v: bigint | null) => v?.toString() ?? null;
  const lines = cart.items
    .map((i) => [i.variantId, i.qty, money(i.unitPrice), money(i.total)])
    // The order of the lines means nothing.
    .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  return createHash('sha256')
    .update(
      JSON.stringify([
        cart.locationId,
        lines,
        cart.coupon && [
          cart.coupon.code,
          cart.coupon.status,
          cart.coupon.freeShipping,
        ],
        money(cart.total),
      ]),
    )
    .digest('base64url')
    .slice(0, 22);
}

function couponView(promotion: PromotionCheck): CartCouponView {
  const { evaluation } = promotion;
  return evaluation.applicable
    ? {
        code: promotion.code,
        status: 'applied',
        reason: null,
        freeShipping: evaluation.freeShipping,
      }
    : {
        code: promotion.code,
        status: 'not_applicable',
        reason: evaluation.reason,
        freeShipping: false,
      };
}
