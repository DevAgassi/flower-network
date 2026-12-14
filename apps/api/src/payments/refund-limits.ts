import type { OrderRow } from '../orders/orders.schema.js';

/**
 * Why money goes back (PAY-03). Each reason has its own upper bound:
 * - `return`: goods came back (a received return of the order); up to what
 *   is left of that return's value (`refund_value - refunded`, PAY-06);
 * - `order_cancelled`: the order was cancelled or its pickup expired after
 *   it was paid (or a payment landed late); up to everything paid;
 * - `overpayment`: more was paid than the order costs (a double charge);
 *   up to the surplus;
 * - `compensation`: a complaint without a return, a delivery fee for a
 *   failed delivery, goodwill; only for a completed or returned order, with
 *   a note; up to what is left of the payment.
 */
export const REFUND_REASONS = [
  'return',
  'order_cancelled',
  'overpayment',
  'compensation',
] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

/** What the limits read; every refund sum counts `pending` and `completed` refunds. */
export interface RefundContext {
  order: Pick<OrderRow, 'state' | 'paymentState' | 'total' | 'paymentTotal'>;
  /** The payment the money goes back to. */
  payment: {
    state: 'pending' | 'completed' | 'failed';
    amount: bigint;
    /** Earlier refunds of this payment. */
    refunded: bigint;
  };
  /** Earlier refunds of the order, per reason. */
  refundedByReason: Readonly<Record<RefundReason, bigint>>;
  /**
   * What is left to refund of the returned goods (PAY-06): for a refund, the
   * chosen return's `refund_value - refunded`; for a summary of the order,
   * the sum of that over its received returns. `0` when nothing came back.
   */
  returnLeft: bigint;
}

export type RefundRefusal =
  | { code: 'order_not_refundable'; message: string }
  | { code: 'payment_not_refundable'; message: string }
  | { code: 'refund_limit_exceeded'; message: string; refundable: bigint };

const CANCELLED_STATES: ReadonlySet<OrderRow['state']> = new Set([
  'cancelled',
  'pickup_expired',
]);
const DELIVERED_STATES: ReadonlySet<OrderRow['state']> = new Set([
  'completed',
  'returned',
]);

/**
 * The most that may be refunded now to this payment for `reason`: the
 * smaller of what is left of the payment and the reason's own bound. A
 * refusal when the order or the payment cannot be refunded for this reason
 * at all. Pure; the caller holds the order's row lock, so the sums cannot
 * change underneath.
 */
export function refundLimit(
  reason: RefundReason,
  ctx: RefundContext,
): { limit: bigint } | RefundRefusal {
  const { order, payment } = ctx;
  if (
    order.paymentState !== 'paid' &&
    order.paymentState !== 'partially_refunded'
  ) {
    return {
      code: 'order_not_refundable',
      message: `The order's payment is ${order.paymentState}`,
    };
  }
  if (payment.state !== 'completed') {
    return {
      code: 'payment_not_refundable',
      message: `The payment is ${payment.state}`,
    };
  }
  const paymentLeft = payment.amount - payment.refunded;

  let reasonLeft: bigint;
  switch (reason) {
    case 'return':
      reasonLeft = ctx.returnLeft;
      break;
    case 'order_cancelled':
      if (!CANCELLED_STATES.has(order.state)) {
        return {
          code: 'order_not_refundable',
          message: `The order is ${order.state}, not cancelled`,
        };
      }
      reasonLeft = paymentLeft;
      break;
    case 'overpayment':
      reasonLeft =
        order.paymentTotal - order.total - ctx.refundedByReason.overpayment;
      break;
    case 'compensation':
      if (!DELIVERED_STATES.has(order.state)) {
        return {
          code: 'order_not_refundable',
          message: `The order is ${order.state}; compensation needs a completed or returned order`,
        };
      }
      reasonLeft = paymentLeft;
      break;
  }
  const limit = min(paymentLeft, reasonLeft);
  return { limit: limit > 0n ? limit : 0n };
}

/** `refundLimit`, then the amount against it; `null` when the refund may go ahead. */
export function checkRefund(
  reason: RefundReason,
  amount: bigint,
  ctx: RefundContext,
): RefundRefusal | null {
  if (amount <= 0n) throw new Error('A refund amount must be positive');
  const result = refundLimit(reason, ctx);
  if ('code' in result) return result;
  if (amount > result.limit) {
    return {
      code: 'refund_limit_exceeded',
      message: `At most ${result.limit} can be refunded for ${reason}`,
      refundable: result.limit,
    };
  }
  return null;
}

const min = (a: bigint, b: bigint): bigint => (a < b ? a : b);
