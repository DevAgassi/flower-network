import type { ApiSchemas } from '@flower/api-client';

// Pure helpers of the cart server functions (no server-only imports, so unit
// tests can load them).

/** Most pieces of one line (the API's limit). */
export const MAX_LINE_QTY = 99;

/** Text of the round cart counter: it has room for two digits. */
export function cartCount(lines: number): string {
  return lines > 99 ? '99+' : String(lines);
}

type ApiCart = ApiSchemas['Cart'];
type ApiCartItem = ApiSchemas['CartItem'];

export type CartLineView = ApiCartItem & {
  /** Money below is formatted in the page locale and network currency. */
  unitPriceText: string | null;
  amountText: string | null;
  totalText: string | null;
};

/** The cart as the web shows it: money also preformatted, never the token. */
export type CartView = Omit<ApiCart, 'items' | 'adjustments'> & {
  items: CartLineView[];
  adjustments: (ApiCart['adjustments'][number] & { amountText: string })[];
  /** True when a promotion takes something off the goods (`promoTotal` below zero). */
  hasDiscount: boolean;
  itemTotalText: string;
  adjustmentTotalText: string;
  promoTotalText: string;
  shipmentTotalText: string;
  totalText: string;
};

/** Why a cart write was refused, in terms the UI can show. */
export type CartErrorCode =
  'line_limit' | 'not_available' | 'location_unavailable' | 'invalid';

export type CartWriteResult =
  { ok: true; cart: CartView } | { ok: false; error: CartErrorCode };

/** Why a coupon code was refused; `invalid` is a malformed code, `no_cart` a gone cart. */
export type CouponRefusal =
  ApiSchemas['PromotionReason'] | 'invalid' | 'no_cart';

export type CouponWriteResult =
  { ok: true; cart: CartView } | { ok: false; reason: CouponRefusal };

const PROMOTION_REASONS: readonly string[] = [
  'not_found',
  'inactive',
  'not_started',
  'expired',
  'usage_limit_reached',
  'code_usage_limit_reached',
  'location_not_eligible',
  'min_total_not_met',
  'no_eligible_items',
] satisfies ApiSchemas['PromotionReason'][];

/**
 * Maps a refused coupon write to a reason: `409 COUPON_NOT_APPLICABLE` carries
 * it, `404` is a gone cart, `400` a malformed code. Null for anything else.
 */
export function couponRefusal(
  status: number,
  body: unknown,
): CouponRefusal | null {
  if (status === 404) return 'no_cart';
  if (status === 400) return 'invalid';
  if (status !== 409 || typeof body !== 'object' || body === null) return null;
  const { code, reason } = body as { code?: unknown; reason?: unknown };
  if (code !== 'COUPON_NOT_APPLICABLE') return null;
  return typeof reason === 'string' && PROMOTION_REASONS.includes(reason)
    ? (reason as CouponRefusal)
    : 'invalid';
}

/** Quantity after adding `add` to `current`, kept within 1–99. */
export function cappedQty(current: number, add: number): number {
  return Math.min(MAX_LINE_QTY, Math.max(1, current + add));
}

/**
 * Maps a refused cart write to a code. `409` on an item write is the line
 * limit; `400` is a variant that cannot be bought (or a bad quantity); a
 * location write answers `404` for a store that is not active.
 */
export function cartWriteError(
  kind: 'item' | 'location',
  status: number,
): CartErrorCode | null {
  if (kind === 'item') {
    if (status === 409) return 'line_limit';
    if (status === 400) return 'not_available';
  } else if (status === 404 || status === 400) {
    return 'location_unavailable';
  }
  return null;
}

/** Adds preformatted money to a cart; `format` takes minor units. */
export function toCartView(
  cart: ApiCart,
  format: (amount: string) => string,
): CartView {
  const maybe = (amount: string | null) =>
    amount === null ? null : format(amount);
  return {
    ...cart,
    items: cart.items.map((item) => ({
      ...item,
      unitPriceText: maybe(item.unitPrice),
      amountText: maybe(item.amount),
      totalText: maybe(item.total),
    })),
    adjustments: cart.adjustments.map((a) => ({
      ...a,
      amountText: format(a.amount),
    })),
    hasDiscount: BigInt(cart.promoTotal) < 0n,
    itemTotalText: format(cart.itemTotal),
    adjustmentTotalText: format(cart.adjustmentTotal),
    promoTotalText: format(cart.promoTotal),
    shipmentTotalText: format(cart.shipmentTotal),
    totalText: format(cart.total),
  };
}
