/**
 * Decides whether a promotion applies to a cart and which adjustments it
 * gives (PRI-02). Pure: no I/O and no clock — the caller passes `now`, the
 * usage counts and, per line, the product and the matched taxons. Every
 * amount is an integer in minor units of the network currency.
 */
import type { AdjustmentInput } from './price-calculation.js';

/** A condition the cart must meet; every rule of a promotion must pass. */
export type PromotionRule =
  | { type: 'item_total'; minAmount: bigint }
  | { type: 'product'; productIds: readonly string[] }
  | { type: 'taxon'; taxonIds: readonly string[] }
  | { type: 'location'; locationIds: readonly string[] };

export type PromotionRuleType = PromotionRule['type'];

/** A percent (whole, 1–100) or a fixed amount. */
export type Discount = { percent: number } | { amount: bigint };

/**
 * What a promotion gives. For `line_discount` a fixed `amount` is per unit
 * (multiplied by the line quantity).
 */
export type PromotionAction =
  | { type: 'order_discount'; discount: Discount }
  | { type: 'line_discount'; discount: Discount }
  | { type: 'free_shipping' };

export type PromotionActionType = PromotionAction['type'];

export interface PromotionDefinition {
  id: string;
  active: boolean;
  startsAt: Date | null;
  expiresAt: Date | null;
  /** Most uses over all codes; null = unlimited. */
  usageLimit: number | null;
  rules: readonly PromotionRule[];
  actions: readonly PromotionAction[];
}

export interface CouponCodeDefinition {
  id: string;
  /** Normalized (upper case); becomes the adjustment label. */
  code: string;
  /** Most uses of this code; null = unlimited. */
  usageLimit: number | null;
}

/** A priced cart line with what the rules need to know about its product. */
export interface PromotionLine {
  key: string;
  productId: string;
  qty: number;
  unitPrice: bigint;
  /** Taxon ids from this promotion's `taxon` rules whose subtree holds the product. */
  matchedTaxonIds: ReadonlySet<string>;
}

export interface PromotionContext {
  now: Date;
  /** The cart's store; null when none is chosen. */
  locationId: string | null;
  lines: readonly PromotionLine[];
  /** Active (not released) redemptions of the promotion and of the code. */
  usage: { promotion: number; code: number };
}

/** Why a code does not apply, in the order the checks run. */
export const PROMOTION_REASONS = [
  'not_found',
  'inactive',
  'not_started',
  'expired',
  'usage_limit_reached',
  'code_usage_limit_reached',
  'location_not_eligible',
  'min_total_not_met',
  'no_eligible_items',
] as const;

export type PromotionReason = (typeof PROMOTION_REASONS)[number];

export type PromotionEvaluation =
  | { applicable: false; reason: PromotionReason }
  | {
      applicable: true;
      /** `promotion` adjustments on lines and the order, in that order. */
      adjustments: AdjustmentInput[];
      /** The promotion takes the delivery cost; see `freeShippingAdjustment`. */
      freeShipping: boolean;
    };

/**
 * Evaluates one promotion reached through one code.
 *
 * Checks, first failure wins: active, `starts_at ≤ now < expires_at`, usage
 * limits of the promotion and the code, then the rules. A line is eligible
 * when it matches every `product` and `taxon` rule (no such rules → every
 * line); with such rules at least one eligible line is required.
 *
 * Amounts: a percent rounds half up to the minor unit; line discounts come
 * first, the order discount's percent base is the lines after them. The
 * requested amounts are returned as they are — `calculatePrice` clamps.
 * A discount that rounds to zero is left out.
 *
 * @throws Error on an impossible definition (a caller bug): a percent
 * outside 1–100, a non-positive fixed amount or minimum, an action type
 * repeated.
 */
export function evaluatePromotion(
  promotion: PromotionDefinition,
  code: CouponCodeDefinition,
  ctx: PromotionContext,
): PromotionEvaluation {
  validateDefinition(promotion);

  if (!promotion.active) return refuse('inactive');
  if (promotion.startsAt && ctx.now < promotion.startsAt) {
    return refuse('not_started');
  }
  if (promotion.expiresAt && ctx.now >= promotion.expiresAt) {
    return refuse('expired');
  }
  if (
    promotion.usageLimit !== null &&
    ctx.usage.promotion >= promotion.usageLimit
  ) {
    return refuse('usage_limit_reached');
  }
  if (code.usageLimit !== null && ctx.usage.code >= code.usageLimit) {
    return refuse('code_usage_limit_reached');
  }

  const productRules: string[][] = [];
  const taxonRules: string[][] = [];
  for (const rule of promotion.rules) {
    switch (rule.type) {
      case 'location':
        if (!ctx.locationId || !rule.locationIds.includes(ctx.locationId)) {
          return refuse('location_not_eligible');
        }
        break;
      case 'item_total': {
        const itemTotal = ctx.lines.reduce(
          (sum, l) => sum + l.unitPrice * BigInt(l.qty),
          0n,
        );
        if (itemTotal < rule.minAmount) return refuse('min_total_not_met');
        break;
      }
      case 'product':
        productRules.push([...rule.productIds]);
        break;
      case 'taxon':
        taxonRules.push([...rule.taxonIds]);
        break;
      default:
        throw new Error(
          `Unknown promotion rule ${(rule as { type: string }).type}`,
        );
    }
  }

  const eligible = ctx.lines.filter(
    (line) =>
      productRules.every((ids) => ids.includes(line.productId)) &&
      taxonRules.every((ids) => ids.some((id) => line.matchedTaxonIds.has(id))),
  );
  if ((productRules.length || taxonRules.length) && !eligible.length) {
    return refuse('no_eligible_items');
  }

  const label = code.code;
  const adjustments: AdjustmentInput[] = [];
  const lineDiscount = new Map<string, bigint>();

  const lineAction = promotion.actions.find((a) => a.type === 'line_discount');
  if (lineAction) {
    for (const line of eligible) {
      const amount = line.unitPrice * BigInt(line.qty);
      const off =
        'percent' in lineAction.discount
          ? percentOf(amount, lineAction.discount.percent)
          : lineAction.discount.amount * BigInt(line.qty);
      if (off === 0n) continue;
      lineDiscount.set(line.key, off);
      adjustments.push({
        source: 'promotion',
        sourceId: promotion.id,
        label,
        target: { kind: 'line', lineKey: line.key },
        amount: -off,
      });
    }
  }

  const orderAction = promotion.actions.find(
    (a) => a.type === 'order_discount',
  );
  if (orderAction) {
    let off: bigint;
    if ('percent' in orderAction.discount) {
      // The base the calculator will clamp against: lines after their discounts.
      const base = ctx.lines.reduce((sum, line) => {
        const amount = line.unitPrice * BigInt(line.qty);
        const rest = amount - (lineDiscount.get(line.key) ?? 0n);
        return sum + (rest > 0n ? rest : 0n);
      }, 0n);
      off = percentOf(base, orderAction.discount.percent);
    } else {
      off = orderAction.discount.amount;
    }
    if (off > 0n) {
      adjustments.push({
        source: 'promotion',
        sourceId: promotion.id,
        label,
        target: { kind: 'order' },
        amount: -off,
      });
    }
  }

  return {
    applicable: true,
    adjustments,
    freeShipping: promotion.actions.some((a) => a.type === 'free_shipping'),
  };
}

/**
 * The shipment discount of a free-shipping promotion once the delivery cost
 * is known (placement); null when there is nothing to take off.
 */
export function freeShippingAdjustment(
  evaluation: PromotionEvaluation,
  promotionId: string,
  label: string,
  deliveryCost: bigint,
): AdjustmentInput | null {
  if (!evaluation.applicable || !evaluation.freeShipping) return null;
  if (deliveryCost <= 0n) return null;
  return {
    source: 'promotion',
    sourceId: promotionId,
    label,
    target: { kind: 'shipment' },
    amount: -deliveryCost,
  };
}

/** `percent` of `base`, rounded half up to the minor unit. */
export function percentOf(base: bigint, percent: number): bigint {
  if (base <= 0n) return 0n;
  return (base * BigInt(percent) + 50n) / 100n;
}

function refuse(reason: PromotionReason): PromotionEvaluation {
  return { applicable: false, reason };
}

function validateDefinition(promotion: PromotionDefinition): void {
  const name = `Promotion ${promotion.id}`;
  const seen = new Set<string>();
  for (const action of promotion.actions) {
    if (seen.has(action.type)) {
      throw new Error(`${name}: action ${action.type} repeated`);
    }
    seen.add(action.type);
    if (action.type !== 'free_shipping')
      validateDiscount(action.discount, name);
  }
  for (const rule of promotion.rules) {
    if (rule.type === 'item_total' && rule.minAmount <= 0n) {
      throw new Error(`${name}: item_total minimum must be positive`);
    }
  }
}

function validateDiscount(discount: Discount, name: string): void {
  if ('percent' in discount) {
    if (
      !Number.isInteger(discount.percent) ||
      discount.percent < 1 ||
      discount.percent > 100
    ) {
      throw new Error(`${name}: percent must be an integer 1–100`);
    }
  } else if (typeof discount.amount !== 'bigint' || discount.amount <= 0n) {
    throw new Error(`${name}: fixed discount must be a positive bigint`);
  }
}
