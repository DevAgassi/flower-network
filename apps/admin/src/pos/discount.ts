import { currencyFractionDigits, minorToDecimal } from '@flower/i18n';
import { parseCost } from '#/documents/money';

/** Mirrors `DISCOUNT_REASONS` of apps/api/src/pricing/manual-adjustments.ts. */
export const DISCOUNT_REASONS = [
  'regular_customer',
  'quality',
  'apology',
  'other',
] as const;
export type DiscountReason = (typeof DISCOUNT_REASONS)[number];

/** Mirror `MAX_DISCOUNT_NOTE` and `MAX_COUPON_INPUT` of apps/api/src/pos/pos.contract.ts. */
export const MAX_DISCOUNT_NOTE = 200;
export const MAX_COUPON_INPUT = 64;

/** A discount a person gives on a line or on the ticket (POS-06). */
export interface Discount {
  /** `amount` is minor units off the whole line or ticket, not per piece. */
  value: { percent: number } | { amount: bigint };
  reason: DiscountReason;
  note: string | null;
}

/** The fields of the discount dialog, as typed. */
export interface DiscountFields {
  kind: 'percent' | 'amount';
  value: string;
  reason: DiscountReason | '';
  note: string;
}

export function discountFieldsOf(
  discount: Discount | undefined,
  currency: string,
): DiscountFields {
  if (!discount) return { kind: 'percent', value: '', reason: '', note: '' };
  const { value, reason, note } = discount;
  return {
    ...('percent' in value
      ? { kind: 'percent' as const, value: String(value.percent) }
      : {
          kind: 'amount' as const,
          value: minorToDecimal(value.amount, currencyFractionDigits(currency)),
        }),
    reason,
    note: note ?? '',
  };
}

export type DiscountParse =
  | { ok: true; discount: Discount }
  | { ok: false; problem: 'percent' | 'amount' | 'reason' | 'note' };

/** The typed fields as a discount, or the first field to correct. */
export function parseDiscount(
  fields: DiscountFields,
  currency: string,
): DiscountParse {
  let value: Discount['value'];
  if (fields.kind === 'percent') {
    const text = fields.value.trim();
    const percent = /^\d{1,3}$/.test(text) ? Number(text) : 0;
    if (percent < 1 || percent > 100) return { ok: false, problem: 'percent' };
    value = { percent };
  } else {
    const parsed = parseCost(fields.value, currency);
    if (!parsed.ok || parsed.amount === 0n) {
      return { ok: false, problem: 'amount' };
    }
    value = { amount: parsed.amount };
  }
  if (fields.reason === '') return { ok: false, problem: 'reason' };
  const note = fields.note.trim();
  if (
    note.length > MAX_DISCOUNT_NOTE ||
    (fields.reason === 'other' && note === '')
  ) {
    return { ok: false, problem: 'note' };
  }
  return {
    ok: true,
    discount: { value, reason: fields.reason, note: note === '' ? null : note },
  };
}

/** The discount as the API takes it (`PosDiscount`). */
export function discountBody({ value, reason, note }: Discount) {
  return {
    ...('percent' in value
      ? { percent: value.percent }
      : { amount: value.amount.toString() }),
    reason,
    ...(note === null ? {} : { note }),
  };
}

/** An approval of a manager, waiting for its sale. */
export interface Approval {
  id: string;
  approvedBy: string;
  maxPercent: number;
}

/** What keeps a priced ticket from being sold; null when nothing does. */
export type PricingBlock = 'coupon' | 'zero' | 'approval';

export function pricingBlock(
  quote: {
    total: string;
    coupon: { reason: string | null } | null;
    approvalRequired: boolean;
    discountPercent: number;
  },
  approval: Approval | null,
): PricingBlock | null {
  if (quote.coupon && quote.coupon.reason !== null) return 'coupon';
  if (BigInt(quote.total) === 0n) return 'zero';
  if (
    quote.approvalRequired &&
    (approval === null || approval.maxPercent < quote.discountPercent)
  ) {
    return 'approval';
  }
  return null;
}
