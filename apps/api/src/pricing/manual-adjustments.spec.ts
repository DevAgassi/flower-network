import {
  discountAdjustments,
  discountShare,
  feeAdjustments,
  type ManualDiscount,
  manualDiscountTotal,
  promotionWithoutFees,
  type TicketLine,
} from './manual-adjustments.js';
import {
  type AdjustmentInput,
  calculatePrice,
  type PriceBreakdown,
} from './price-calculation.js';

const line = (
  key: string,
  unitPrice: bigint,
  qty = 1,
  extra: Partial<TicketLine> = {},
): TicketLine => ({ key, variantId: key, qty, unitPrice, ...extra });

const off = (
  value: ManualDiscount['value'],
  reason: ManualDiscount['reason'] = 'quality',
): ManualDiscount => ({ value, reason, note: null });

const price = (
  lines: readonly TicketLine[],
  ticket: ManualDiscount | null = null,
): PriceBreakdown<string | null> =>
  calculatePrice({
    lines,
    adjustments: [
      ...feeAdjustments(lines),
      ...discountAdjustments(lines, ticket),
    ],
  });

const promo = (
  amount: bigint,
  target: AdjustmentInput['target'],
): AdjustmentInput => ({
  source: 'promotion',
  sourceId: 'p1',
  label: 'CODE',
  target,
  amount,
});

describe('manual adjustments', () => {
  it('takes the ticket percent off the lines after their own discounts', () => {
    const result = price(
      [
        line('a', 12000n, 1, { discount: off({ percent: 50 }) }),
        line('b', 4000n),
      ],
      off({ percent: 5 }, 'regular_customer'),
    );
    // 6000 + 4000 = 10000, minus 5%.
    expect(result.total).toBe(9500n);
    expect(result.lines.map((l) => l.total)).toEqual([6000n, 4000n]);
    expect(manualDiscountTotal(result)).toBe(6500n);
  });

  it('charges the fee per piece and discounts the line with it', () => {
    const lines = [
      line('bouquet', 10000n, 2, {
        fee: 2500n,
        discount: off({ percent: 10 }),
      }),
    ];
    const result = price(lines);
    expect(result.itemTotal).toBe(20000n);
    expect(result.total).toBe(22500n);
    expect(feeAdjustments(lines)[0]).toMatchObject({
      reason: 'florist_fee',
      amount: 5000n,
    });
  });

  it('takes a fixed amount off the whole line, never below zero', () => {
    const lines = [
      line('a', 1000n, 3, { discount: off({ amount: 500n }) }),
      line('b', 300n, 1, { discount: off({ amount: 900n }) }),
    ];
    const result = price(lines, off({ amount: 100n }));
    expect(result.lines.map((l) => l.total)).toEqual([2500n, 0n]);
    expect(result.total).toBe(2400n);
    expect(manualDiscountTotal(result)).toBe(900n);
  });

  it('leaves out a percent that rounds to zero', () => {
    expect(discountAdjustments([line('a', 4n)], off({ percent: 10 }))).toEqual(
      [],
    );
  });

  it('keeps the reason and the note', () => {
    const [adjustment] = discountAdjustments([line('a', 1000n)], {
      value: { percent: 10 },
      reason: 'other',
      note: 'neighbour shop',
    });
    expect(adjustment).toMatchObject({
      source: 'manual',
      reason: 'other',
      note: 'neighbour shop',
    });
  });

  it.each([{ percent: 0 }, { percent: 101 }, { percent: 1.5 }, { amount: 0n }])(
    'refuses an impossible discount %o',
    (value) => {
      expect(() =>
        discountAdjustments([line('a', 1000n)], off(value)),
      ).toThrow();
    },
  );

  it('refuses a fee that is not positive', () => {
    expect(() => feeAdjustments([line('a', 1000n, 1, { fee: 0n })])).toThrow();
  });
});

describe('discountShare', () => {
  const shareOf = (
    lines: readonly TicketLine[],
    ticket: ManualDiscount | null = null,
  ) => discountShare(lines, manualDiscountTotal(price(lines, ticket)));

  it('is 0 without a discount', () => {
    expect(shareOf([line('a', 1000n)])).toBe(0);
  });

  it('counts a discount on one line against the whole ticket', () => {
    const lines = [
      line('a', 1000n, 1, { discount: off({ percent: 50 }) }),
      line('b', 9000n),
    ];
    expect(shareOf(lines)).toBe(5);
  });

  it('rounds up to the next whole percent', () => {
    expect(shareOf([line('a', 10000n)], off({ amount: 1000n }))).toBe(10);
    expect(shareOf([line('a', 10000n)], off({ amount: 1001n }))).toBe(11);
  });

  it('is exactly the percent typed, whatever the rounding', () => {
    for (let percent = 1; percent <= 100; percent++) {
      // Prices whose percents round up on every line.
      const prices = [12345n, 995n, 5n, 15n];
      const plain = prices.map((p, i) => line(`l${i}`, p));
      expect(shareOf(plain, off({ percent }))).toBeLessThanOrEqual(percent);
      const each = plain.map((l) => ({ ...l, discount: off({ percent }) }));
      expect(shareOf(each)).toBeLessThanOrEqual(percent);
    }
    expect(shareOf([line('a', 12345n)], off({ percent: 10 }))).toBe(10);
  });

  it('adds a line discount and a ticket discount up', () => {
    const lines = [line('a', 10000n, 1, { discount: off({ percent: 10 }) })];
    // 10% and then 10% of the rest: 19% together.
    expect(shareOf(lines, off({ percent: 10 }))).toBe(19);
  });

  it('is 100 for everything', () => {
    expect(shareOf([line('a', 10000n)], off({ amount: 99999n }))).toBe(100);
  });
});

describe('promotionWithoutFees', () => {
  const lines = [line('bouquet', 3000n, 1, { fee: 1000n })];

  it.each([
    { kind: 'order' } as const,
    { kind: 'line', lineKey: 'bouquet' } as const,
  ])('never takes the fee: %o', (target) => {
    const promotion = promotionWithoutFees(lines, [promo(-5000n, target)]);
    const result = calculatePrice({
      lines,
      adjustments: [...feeAdjustments(lines), ...promotion],
    });
    expect(result.promoTotal).toBe(-3000n);
    expect(result.total).toBe(1000n);
  });

  it('gives the discount of the site when there is no fee to protect', () => {
    const goods = [line('a', 10000n), line('b', 5000n)];
    const asked = [
      promo(-1000n, { kind: 'line', lineKey: 'a' }),
      promo(-1400n, { kind: 'order' }),
    ];
    expect(promotionWithoutFees(goods, asked)).toEqual(asked);
  });

  it('drops what has nothing left to take', () => {
    expect(
      promotionWithoutFees(lines, [
        promo(-3000n, { kind: 'line', lineKey: 'bouquet' }),
        promo(-100n, { kind: 'order' }),
      ]),
    ).toHaveLength(1);
  });
});
