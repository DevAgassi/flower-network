import { describe, expect, it } from 'vitest';
import { refundDueOf, type RefundDueInput } from './return-refund-due.js';

const base: RefundDueInput = {
  state: 'received',
  refundValue: 10_000n,
  refunded: 0n,
  refundWaivedAt: null,
  orderPaymentState: 'paid',
  orderPaymentTotal: 50_000n,
  orderRefundTotal: 0n,
};

describe('refundDueOf', () => {
  it('is the value left of the return', () => {
    expect(refundDueOf({ ...base, refunded: 4_000n })).toBe(6_000n);
  });

  it('is capped by what the order still holds', () => {
    expect(
      refundDueOf({
        ...base,
        orderPaymentState: 'partially_refunded',
        orderRefundTotal: 45_000n,
      }),
    ).toBe(5_000n);
  });

  it('is zero for a return that is not received', () => {
    expect(refundDueOf({ ...base, state: 'authorized' })).toBe(0n);
  });

  it('is zero for a waived return', () => {
    expect(refundDueOf({ ...base, refundWaivedAt: new Date() })).toBe(0n);
  });

  it('is zero when the order holds no money', () => {
    expect(refundDueOf({ ...base, orderPaymentState: 'refunded' })).toBe(0n);
    expect(refundDueOf({ ...base, orderPaymentState: 'unpaid' })).toBe(0n);
  });

  it('is never negative', () => {
    expect(refundDueOf({ ...base, refunded: 12_000n })).toBe(0n);
    expect(refundDueOf({ ...base, refundValue: 0n })).toBe(0n);
    expect(refundDueOf({ ...base, orderRefundTotal: 50_000n })).toBe(0n);
  });
});
