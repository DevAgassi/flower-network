import { describe, expect, it } from 'vitest';
import {
  type PaymentOption,
  allowedReasons,
  amountText,
  limitFor,
  noteRequired,
  parseRefundAmount,
  pickPayment,
  pickReason,
  pickReturn,
  returnRequired,
} from './form';

function payment(
  refundable: string,
  limits: Partial<PaymentOption['limits']> = {},
): PaymentOption {
  return {
    id: `p-${refundable}`,
    method: 'online_card',
    provider: 'liqpay',
    amount: '10000',
    refunded: '0',
    refundable,
    limits: {
      return: null,
      order_cancelled: null,
      overpayment: null,
      compensation: null,
      ...limits,
    },
  };
}

describe('pickPayment', () => {
  it('takes the payment with the most left to refund', () => {
    const picked = pickPayment([
      payment('1000'),
      payment('9000'),
      payment('4000'),
    ]);
    expect(picked?.refundable).toBe('9000');
  });

  it('takes the first on a tie', () => {
    const [a, b] = [payment('500'), { ...payment('500'), id: 'other' }];
    expect(pickPayment([a, b])).toBe(a);
  });

  it('compares numbers, not strings', () => {
    expect(pickPayment([payment('900'), payment('10000')])?.refundable).toBe(
      '10000',
    );
  });

  it('is null when nothing is left on any payment', () => {
    expect(pickPayment([payment('0'), payment('0')])).toBeNull();
    expect(pickPayment([])).toBeNull();
  });
});

describe('limitFor and allowedReasons', () => {
  const p = payment('8000', {
    return: '3000',
    overpayment: '0',
    compensation: '8000',
  });

  it('reads the limit of a reason', () => {
    expect(limitFor(p, 'return')).toBe(3000n);
  });

  it('treats null and zero as not allowed', () => {
    expect(limitFor(p, 'order_cancelled')).toBeNull();
    expect(limitFor(p, 'overpayment')).toBeNull();
  });

  it('lists the allowed reasons in the order of the select', () => {
    expect(allowedReasons(p)).toEqual(['return', 'compensation']);
  });
});

describe('pickReason', () => {
  const p = payment('8000', { return: '3000', order_cancelled: '8000' });

  it('starts with return when opened from a return', () => {
    expect(pickReason(p, true)).toBe('return');
  });

  it('skips return otherwise, a return would have to be picked first', () => {
    expect(pickReason(p, false)).toBe('order_cancelled');
  });

  it('falls back to return when it is the only one', () => {
    expect(pickReason(payment('1', { return: '1' }), false)).toBe('return');
  });

  it('is null when no reason is allowed', () => {
    expect(pickReason(payment('0'), false)).toBeNull();
  });
});

describe('amountText', () => {
  const p = payment('8000', { return: '3050' });

  it('prefills the limit of the reason as decimal text', () => {
    expect(amountText(p, 'return', 2)).toBe('30.50');
    expect(amountText(p, 'return', 0)).toBe('3050');
  });

  it('is empty without a reason or a limit', () => {
    expect(amountText(p, null, 2)).toBe('');
    expect(amountText(p, 'compensation', 2)).toBe('');
  });
});

describe('required fields', () => {
  it('needs a note for compensation only', () => {
    expect(noteRequired('compensation')).toBe(true);
    expect(noteRequired('return')).toBe(false);
    expect(noteRequired(null)).toBe(false);
  });

  it('needs a return for the reason return only', () => {
    expect(returnRequired('return')).toBe(true);
    expect(returnRequired('overpayment')).toBe(false);
  });
});

describe('parseRefundAmount', () => {
  it('accepts an amount up to the limit', () => {
    expect(parseRefundAmount('30.50', 'UAH', 3050n)).toEqual({
      ok: true,
      amount: 3050n,
    });
    expect(parseRefundAmount('1', 'UAH', 3050n)).toEqual({
      ok: true,
      amount: 100n,
    });
  });

  it('rejects zero, text and amounts above the limit', () => {
    expect(parseRefundAmount('0', 'UAH', 3050n)).toEqual({
      ok: false,
      problem: 'zero',
    });
    expect(parseRefundAmount('abc', 'UAH', 3050n)).toEqual({
      ok: false,
      problem: 'invalid',
    });
    expect(parseRefundAmount('30.51', 'UAH', 3050n)).toEqual({
      ok: false,
      problem: 'overLimit',
    });
  });

  it('rejects any amount when the reason has no limit', () => {
    expect(parseRefundAmount('1', 'UAH', null)).toEqual({
      ok: false,
      problem: 'overLimit',
    });
  });
});

describe('pickReturn', () => {
  const returns = [{ id: 'AAA' }, { id: 'bbb' }];

  it('takes the return named in the URL, ignoring case', () => {
    expect(pickReturn(returns, 'aaa')).toBe(returns[0]);
    expect(pickReturn(returns, 'BBB')).toBe(returns[1]);
  });

  it('takes the only return when none is named', () => {
    expect(pickReturn([returns[1]], undefined)).toBe(returns[1]);
  });

  it('leaves the choice to the user among several or an unknown id', () => {
    expect(pickReturn(returns, undefined)).toBeNull();
    expect(pickReturn(returns, 'zzz')).toBeNull();
  });
});
