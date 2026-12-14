import { describe, expect, it } from 'vitest';
import {
  checkRefund,
  type RefundContext,
  type RefundReason,
  refundLimit,
} from './refund-limits.js';

const none: Record<RefundReason, bigint> = {
  return: 0n,
  order_cancelled: 0n,
  overpayment: 0n,
  compensation: 0n,
};

function ctx(over: {
  order?: Partial<RefundContext['order']>;
  payment?: Partial<RefundContext['payment']>;
  refundedByReason?: Partial<Record<RefundReason, bigint>>;
  returnLeft?: bigint;
}): RefundContext {
  return {
    order: {
      state: 'completed',
      paymentState: 'paid',
      total: 10_000n,
      paymentTotal: 10_000n,
      ...over.order,
    },
    payment: {
      state: 'completed',
      amount: 10_000n,
      refunded: 0n,
      ...over.payment,
    },
    refundedByReason: { ...none, ...over.refundedByReason },
    returnLeft: over.returnLeft ?? 0n,
  };
}

describe('refundLimit', () => {
  it('refuses an order whose payment is not paid', () => {
    for (const paymentState of ['pending', 'failed', 'refunded'] as const) {
      expect(
        refundLimit('compensation', ctx({ order: { paymentState } })),
      ).toMatchObject({ code: 'order_not_refundable' });
    }
  });

  it('accepts a partially refunded order', () => {
    expect(
      refundLimit(
        'compensation',
        ctx({
          order: { paymentState: 'partially_refunded' },
          payment: { refunded: 4_000n },
        }),
      ),
    ).toEqual({ limit: 6_000n });
  });

  it('refuses a payment that is not completed', () => {
    expect(
      refundLimit('compensation', ctx({ payment: { state: 'failed' } })),
    ).toMatchObject({ code: 'payment_not_refundable' });
  });

  it("limits a return refund to what is left of the return's value", () => {
    expect(refundLimit('return', ctx({ returnLeft: 3_000n }))).toEqual({
      limit: 3_000n,
    });
    // Earlier return refunds are already out of `returnLeft`.
    expect(
      refundLimit(
        'return',
        ctx({ returnLeft: 500n, refundedByReason: { return: 2_500n } }),
      ),
    ).toEqual({ limit: 500n });
    expect(refundLimit('return', ctx({}))).toEqual({ limit: 0n });
    expect(refundLimit('return', ctx({ returnLeft: -100n }))).toEqual({
      limit: 0n,
    });
  });

  it('never goes above what is left of the payment', () => {
    expect(
      refundLimit(
        'return',
        ctx({
          returnLeft: 10_000n,
          payment: { amount: 6_000n, refunded: 1_000n },
        }),
      ),
    ).toEqual({ limit: 5_000n });
  });

  it('allows order_cancelled only for a cancelled or expired order', () => {
    expect(
      refundLimit('order_cancelled', ctx({ order: { state: 'cancelled' } })),
    ).toEqual({ limit: 10_000n });
    expect(
      refundLimit(
        'order_cancelled',
        ctx({ order: { state: 'pickup_expired' }, payment: { refunded: 1n } }),
      ),
    ).toEqual({ limit: 9_999n });
    expect(refundLimit('order_cancelled', ctx({}))).toMatchObject({
      code: 'order_not_refundable',
    });
  });

  it('limits an overpayment refund to the surplus', () => {
    const doubled = ctx({
      order: { state: 'confirmed', paymentTotal: 20_000n },
    });
    expect(refundLimit('overpayment', doubled)).toEqual({ limit: 10_000n });
    expect(
      refundLimit('overpayment', {
        ...doubled,
        refundedByReason: { ...none, overpayment: 10_000n },
      }),
    ).toEqual({ limit: 0n });
    expect(refundLimit('overpayment', ctx({}))).toEqual({ limit: 0n });
  });

  it('allows compensation only for a completed or returned order', () => {
    expect(
      refundLimit('compensation', ctx({ order: { state: 'returned' } })),
    ).toEqual({ limit: 10_000n });
    for (const state of ['placed', 'in_delivery', 'cancelled'] as const) {
      expect(
        refundLimit('compensation', ctx({ order: { state } })),
      ).toMatchObject({ code: 'order_not_refundable' });
    }
  });
});

describe('checkRefund', () => {
  it('passes an amount within the limit', () => {
    expect(checkRefund('return', 3_000n, ctx({ returnLeft: 3_000n }))).toBe(
      null,
    );
  });

  it('refuses an amount above the limit with the refundable amount', () => {
    expect(
      checkRefund('return', 3_001n, ctx({ returnLeft: 3_000n })),
    ).toMatchObject({ code: 'refund_limit_exceeded', refundable: 3_000n });
  });

  it('passes a refusal of the reason through', () => {
    expect(checkRefund('order_cancelled', 1n, ctx({}))).toMatchObject({
      code: 'order_not_refundable',
    });
  });

  it('throws on a non-positive amount (the contract rejects it first)', () => {
    expect(() => checkRefund('compensation', 0n, ctx({}))).toThrow();
  });
});
