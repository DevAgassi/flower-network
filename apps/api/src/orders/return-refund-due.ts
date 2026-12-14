/** Order payment states in which the order still holds the customer's money. */
export const REFUNDABLE_PAYMENT_STATES = [
  'paid',
  'partially_refunded',
] as const;

export interface RefundDueInput {
  state: string;
  refundValue: bigint;
  refunded: bigint;
  refundWaivedAt: Date | null;
  orderPaymentState: string;
  orderPaymentTotal: bigint;
  orderRefundTotal: bigint;
}

/**
 * What is still due to the customer for a return (PAY-06), minor units:
 * `min(refund_value - refunded, payment_total - refund_total)` for a received,
 * not waived return of an order that still holds money; `0` otherwise and
 * never negative. Pure.
 */
export function refundDueOf(input: RefundDueInput): bigint {
  if (input.state !== 'received' || input.refundWaivedAt !== null) return 0n;
  if (
    !(REFUNDABLE_PAYMENT_STATES as readonly string[]).includes(
      input.orderPaymentState,
    )
  ) {
    return 0n;
  }
  const own = input.refundValue - input.refunded;
  const held = input.orderPaymentTotal - input.orderRefundTotal;
  const due = own < held ? own : held;
  return due > 0n ? due : 0n;
}
