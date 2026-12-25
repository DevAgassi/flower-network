import { describe, expect, it } from 'vitest';
import {
  type DiscountFields,
  discountBody,
  discountFieldsOf,
  parseDiscount,
  pricingBlock,
} from './discount';

const fields = (overrides: Partial<DiscountFields> = {}): DiscountFields => ({
  kind: 'percent',
  value: '15',
  reason: 'quality',
  note: '',
  ...overrides,
});

describe('parseDiscount', () => {
  it('reads a whole percent from 1 to 100', () => {
    expect(parseDiscount(fields({ value: ' 100 ' }), 'UAH')).toEqual({
      ok: true,
      discount: { value: { percent: 100 }, reason: 'quality', note: null },
    });
    for (const value of ['', '0', '101', '5.5', '-5', 'x']) {
      expect(parseDiscount(fields({ value }), 'UAH')).toEqual({
        ok: false,
        problem: 'percent',
      });
    }
  });

  it('reads an amount in minor units, above zero', () => {
    expect(
      parseDiscount(fields({ kind: 'amount', value: '12,50' }), 'UAH'),
    ).toMatchObject({ ok: true, discount: { value: { amount: 1250n } } });
    for (const value of ['', '0', '-1', 'x']) {
      expect(parseDiscount(fields({ kind: 'amount', value }), 'UAH')).toEqual({
        ok: false,
        problem: 'amount',
      });
    }
  });

  it('needs a reason, and a note for "other"', () => {
    expect(parseDiscount(fields({ reason: '' }), 'UAH')).toEqual({
      ok: false,
      problem: 'reason',
    });
    expect(
      parseDiscount(fields({ reason: 'other', note: '  ' }), 'UAH'),
    ).toEqual({ ok: false, problem: 'note' });
    expect(
      parseDiscount(fields({ reason: 'other', note: ' display ' }), 'UAH'),
    ).toMatchObject({ ok: true, discount: { note: 'display' } });
  });
});

describe('discountFieldsOf', () => {
  it('opens a saved discount as it was typed', () => {
    for (const typed of [
      fields(),
      fields({ kind: 'amount', value: '12.50', reason: 'other', note: 'x' }),
    ]) {
      const parsed = parseDiscount(typed, 'UAH');
      expect(parsed.ok && discountFieldsOf(parsed.discount, 'UAH')).toEqual(
        typed,
      );
    }
  });
});

describe('discountBody', () => {
  it('sends either the percent or the amount, and a note only when there is one', () => {
    expect(
      discountBody({ value: { percent: 5 }, reason: 'apology', note: null }),
    ).toEqual({ percent: 5, reason: 'apology' });
    expect(
      discountBody({ value: { amount: 700n }, reason: 'other', note: 'x' }),
    ).toEqual({ amount: '700', reason: 'other', note: 'x' });
  });
});

describe('pricingBlock', () => {
  const quote = {
    total: '1000',
    coupon: null,
    approvalRequired: false,
    discountPercent: 0,
  };

  it('lets a ticket within the limit through', () => {
    expect(pricingBlock(quote, null)).toBeNull();
    expect(
      pricingBlock({ ...quote, coupon: { reason: null } }, null),
    ).toBeNull();
  });

  it('stops a code that gives nothing and a ticket of zero', () => {
    expect(
      pricingBlock({ ...quote, coupon: { reason: 'expired' } }, null),
    ).toBe('coupon');
    expect(pricingBlock({ ...quote, total: '0' }, null)).toBe('zero');
  });

  it('needs an approval that covers the discount', () => {
    const over = { ...quote, approvalRequired: true, discountPercent: 25 };
    const approval = { id: 'a', approvedBy: 'Olha', maxPercent: 25 };
    expect(pricingBlock(over, null)).toBe('approval');
    expect(pricingBlock(over, approval)).toBeNull();
    expect(pricingBlock({ ...over, discountPercent: 26 }, approval)).toBe(
      'approval',
    );
  });
});
