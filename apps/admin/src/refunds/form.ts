/** Pure helpers of the refund screens: which payment and reason the form starts with, the limit of a reason, the checks before submit. */
import { minorToDecimal } from '@flower/i18n';
import { parseCost } from '#/documents/money';

export const REFUND_REASONS = [
  'return',
  'order_cancelled',
  'overpayment',
  'compensation',
] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

export const REFUND_STATES = ['pending', 'completed', 'failed'] as const;

/** Mirrors `note` of apps/api/src/payments/refunds.contract.ts. */
export const MAX_REFUND_NOTE = 500;

/** The part of a `RefundablePayment` the form reads. */
export interface PaymentOption {
  id: string;
  method: 'online_card' | 'pos_cash' | 'pos_card';
  provider: string;
  amount: string;
  refunded: string;
  refundable: string;
  limits: Record<RefundReason, string | null>;
}

/** The payment with the most left to refund (the first one on a tie); null when nothing can be refunded. */
export function pickPayment<T extends Pick<PaymentOption, 'refundable'>>(
  payments: readonly T[],
): T | null {
  let best: T | null = null;
  for (const payment of payments) {
    const left = BigInt(payment.refundable);
    if (left > 0n && (best === null || left > BigInt(best.refundable))) {
      best = payment;
    }
  }
  return best;
}

/** What the payment can take for a reason, minor units; null when the reason is not allowed now (or the limit is zero). */
export function limitFor(
  payment: Pick<PaymentOption, 'limits'>,
  reason: RefundReason,
): bigint | null {
  const limit = payment.limits[reason];
  if (limit === null) return null;
  const value = BigInt(limit);
  return value > 0n ? value : null;
}

/** The part of a received return the form reads. */
export interface ReturnOption {
  id: string;
  number: string;
  refundValue: string;
  refunded: string;
}

/** What is left to refund for a return, minor units, never below zero. */
export function returnLeft(
  ret: Pick<ReturnOption, 'refundValue' | 'refunded'>,
): bigint {
  const left = BigInt(ret.refundValue) - BigInt(ret.refunded);
  return left > 0n ? left : 0n;
}

/**
 * The limit of reason `return`: what the payment takes, and no more than is
 * left of the chosen return. Without a chosen return it is the payment's own
 * limit; null when the reason is not allowed or the return has nothing left.
 */
export function returnLimit(
  payment: Pick<PaymentOption, 'limits'>,
  ret: Pick<ReturnOption, 'refundValue' | 'refunded'> | null,
): bigint | null {
  const limit = limitFor(payment, 'return');
  if (limit === null || ret === null) return limit;
  const left = returnLeft(ret);
  if (left === 0n) return null;
  return left < limit ? left : limit;
}

/** The limit of the amount: per return for reason `return`, else `limitFor`. */
export function amountLimit(
  payment: Pick<PaymentOption, 'limits'>,
  reason: RefundReason,
  ret: Pick<ReturnOption, 'refundValue' | 'refunded'> | null,
): bigint | null {
  return reason === 'return'
    ? returnLimit(payment, ret)
    : limitFor(payment, reason);
}

/** The reasons the payment accepts now, in the order of the select. */
export function allowedReasons(
  payment: Pick<PaymentOption, 'limits'>,
): RefundReason[] {
  return REFUND_REASONS.filter((reason) => limitFor(payment, reason) !== null);
}

/**
 * The reason the form starts with: `return` when it was opened from a return
 * (and the payment takes it), else the first allowed one. Null when none.
 */
export function pickReason(
  payment: Pick<PaymentOption, 'limits'>,
  fromReturn: boolean,
): RefundReason | null {
  const allowed = allowedReasons(payment);
  if (fromReturn && allowed.includes('return')) return 'return';
  // Without a return the first reason is not `return`: it needs a return picked.
  return allowed.find((reason) => reason !== 'return') ?? allowed[0] ?? null;
}

/** The amount field prefilled with the limit of the reason (decimal text of the currency). */
export function amountText(
  payment: Pick<PaymentOption, 'limits'>,
  reason: RefundReason | null,
  fractionDigits: number,
  ret: Pick<ReturnOption, 'refundValue' | 'refunded'> | null = null,
): string {
  if (reason === null) return '';
  const limit = amountLimit(payment, reason, ret);
  return limit === null ? '' : minorToDecimal(limit, fractionDigits);
}

/** `compensation` needs a note. */
export function noteRequired(reason: RefundReason | null): boolean {
  return reason === 'compensation';
}

/** `return` needs a received return picked, no other reason takes one. */
export function returnRequired(reason: RefundReason | null): boolean {
  return reason === 'return';
}

export type AmountProblem = 'invalid' | 'tooLarge' | 'zero' | 'overLimit';

export type AmountParse =
  { ok: true; amount: bigint } | { ok: false; problem: AmountProblem };

/** Text of the amount field → minor units, at most `limit`. */
export function parseRefundAmount(
  text: string,
  currency: string,
  limit: bigint | null,
): AmountParse {
  const parsed = parseCost(text, currency);
  if (!parsed.ok) return parsed;
  if (parsed.amount === 0n) return { ok: false, problem: 'zero' };
  if (limit === null || parsed.amount > limit) {
    return { ok: false, problem: 'overLimit' };
  }
  return { ok: true, amount: parsed.amount };
}

/** The received return to preselect: the one named in the URL when the order has it (ids compare case-insensitively), else the only one. */
export function pickReturn<T extends { id: string }>(
  returns: readonly T[],
  wanted: string | undefined,
): T | null {
  const found = wanted
    ? returns.find((ret) => ret.id.toLowerCase() === wanted.toLowerCase())
    : undefined;
  if (found) return found;
  return returns.length === 1 ? returns[0] : null;
}
