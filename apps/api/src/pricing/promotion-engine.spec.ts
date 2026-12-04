import { describe, expect, it } from 'vitest';
import { calculatePrice } from './price-calculation.js';
import {
  type CouponCodeDefinition,
  evaluatePromotion,
  freeShippingAdjustment,
  percentOf,
  type PromotionAction,
  type PromotionContext,
  type PromotionDefinition,
  type PromotionLine,
  type PromotionRule,
} from './promotion-engine.js';

const NOW = new Date('2026-06-01T10:00:00Z');

const line = (
  key: string,
  unitPrice: bigint,
  qty = 1,
  extra: Partial<PromotionLine> = {},
): PromotionLine => ({
  key,
  productId: `p-${key}`,
  qty,
  unitPrice,
  matchedTaxonIds: new Set(),
  ...extra,
});

const promo = (
  actions: PromotionAction[],
  rules: PromotionRule[] = [],
  extra: Partial<PromotionDefinition> = {},
): PromotionDefinition => ({
  id: 'promo',
  active: true,
  startsAt: null,
  expiresAt: null,
  usageLimit: null,
  rules,
  actions,
  ...extra,
});

const code: CouponCodeDefinition = {
  id: 'code',
  code: 'SPRING10',
  usageLimit: null,
};

const ctx = (extra: Partial<PromotionContext> = {}): PromotionContext => ({
  now: NOW,
  locationId: 'store',
  lines: [line('a', 1000n, 2)],
  usage: { promotion: 0, code: 0 },
  ...extra,
});

const percentOrder: PromotionAction = {
  type: 'order_discount',
  discount: { percent: 10 },
};

function applied(result: ReturnType<typeof evaluatePromotion>) {
  if (!result.applicable) throw new Error(`refused: ${result.reason}`);
  return result;
}

describe('evaluatePromotion reasons', () => {
  it('refuses an inactive promotion', () => {
    expect(
      evaluatePromotion(
        promo([percentOrder], [], { active: false }),
        code,
        ctx(),
      ),
    ).toEqual({ applicable: false, reason: 'inactive' });
  });

  it('starts exactly at startsAt', () => {
    const p = promo([percentOrder], [], { startsAt: NOW });
    expect(evaluatePromotion(p, code, ctx()).applicable).toBe(true);
    expect(
      evaluatePromotion(p, code, ctx({ now: new Date(NOW.getTime() - 1) })),
    ).toEqual({ applicable: false, reason: 'not_started' });
  });

  it('expires exactly at expiresAt', () => {
    const p = promo([percentOrder], [], { expiresAt: NOW });
    expect(evaluatePromotion(p, code, ctx())).toEqual({
      applicable: false,
      reason: 'expired',
    });
    expect(
      evaluatePromotion(p, code, ctx({ now: new Date(NOW.getTime() - 1) }))
        .applicable,
    ).toBe(true);
  });

  it('refuses when the promotion usage reached the limit', () => {
    const p = promo([percentOrder], [], { usageLimit: 2 });
    expect(
      evaluatePromotion(p, code, ctx({ usage: { promotion: 1, code: 1 } }))
        .applicable,
    ).toBe(true);
    expect(
      evaluatePromotion(p, code, ctx({ usage: { promotion: 2, code: 0 } })),
    ).toEqual({ applicable: false, reason: 'usage_limit_reached' });
  });

  it('refuses when the code usage reached its limit', () => {
    const limited = { ...code, usageLimit: 1 };
    expect(
      evaluatePromotion(
        promo([percentOrder]),
        limited,
        ctx({ usage: { promotion: 1, code: 1 } }),
      ),
    ).toEqual({ applicable: false, reason: 'code_usage_limit_reached' });
    expect(
      evaluatePromotion(
        promo([percentOrder]),
        limited,
        ctx({ usage: { promotion: 0, code: 0 } }),
      ).applicable,
    ).toBe(true);
  });

  it('checks the promotion limit before the code limit', () => {
    const p = promo([percentOrder], [], { usageLimit: 1 });
    expect(
      evaluatePromotion(
        p,
        { ...code, usageLimit: 1 },
        ctx({ usage: { promotion: 1, code: 1 } }),
      ),
    ).toEqual({ applicable: false, reason: 'usage_limit_reached' });
  });

  it('refuses a store outside the location rule, or none', () => {
    const p = promo(
      [percentOrder],
      [{ type: 'location', locationIds: ['store'] }],
    );
    expect(evaluatePromotion(p, code, ctx()).applicable).toBe(true);
    expect(evaluatePromotion(p, code, ctx({ locationId: 'other' }))).toEqual({
      applicable: false,
      reason: 'location_not_eligible',
    });
    expect(evaluatePromotion(p, code, ctx({ locationId: null }))).toEqual({
      applicable: false,
      reason: 'location_not_eligible',
    });
  });

  it('refuses a cart below the minimum total, passes at it', () => {
    const p = promo([percentOrder], [{ type: 'item_total', minAmount: 2000n }]);
    expect(evaluatePromotion(p, code, ctx()).applicable).toBe(true);
    expect(
      evaluatePromotion(p, code, ctx({ lines: [line('a', 1999n)] })),
    ).toEqual({ applicable: false, reason: 'min_total_not_met' });
  });

  it('refuses when no line matches the product or taxon rules', () => {
    const byProduct = promo(
      [percentOrder],
      [{ type: 'product', productIds: ['p-zzz'] }],
    );
    expect(evaluatePromotion(byProduct, code, ctx())).toEqual({
      applicable: false,
      reason: 'no_eligible_items',
    });
    const byTaxon = promo(
      [percentOrder],
      [{ type: 'taxon', taxonIds: ['roses'] }],
    );
    expect(evaluatePromotion(byTaxon, code, ctx())).toEqual({
      applicable: false,
      reason: 'no_eligible_items',
    });
  });

  it('runs the checks in the documented order', () => {
    const p = promo(
      [percentOrder],
      [{ type: 'item_total', minAmount: 10n ** 9n }],
      { active: false },
    );
    expect(evaluatePromotion(p, code, ctx())).toEqual({
      applicable: false,
      reason: 'inactive',
    });
  });
});

describe('eligible lines', () => {
  const lines = [
    line('rose', 1000n, 2, {
      productId: 'p-rose',
      matchedTaxonIds: new Set(['roses']),
    }),
    line('tulip', 500n, 1, {
      productId: 'p-tulip',
      matchedTaxonIds: new Set(['tulips']),
    }),
    line('vase', 3000n, 1, { productId: 'p-vase' }),
  ];
  const fixed: PromotionAction = {
    type: 'line_discount',
    discount: { amount: 100n },
  };

  it('with no product or taxon rules every line is eligible', () => {
    const result = applied(
      evaluatePromotion(promo([fixed]), code, ctx({ lines })),
    );
    expect(result.adjustments.map((a) => a.target)).toEqual([
      { kind: 'line', lineKey: 'rose' },
      { kind: 'line', lineKey: 'tulip' },
      { kind: 'line', lineKey: 'vase' },
    ]);
  });

  it('a product rule selects its lines', () => {
    const result = applied(
      evaluatePromotion(
        promo(
          [fixed],
          [{ type: 'product', productIds: ['p-vase', 'p-tulip'] }],
        ),
        code,
        ctx({ lines }),
      ),
    );
    expect(result.adjustments.map((a) => a.target)).toEqual([
      { kind: 'line', lineKey: 'tulip' },
      { kind: 'line', lineKey: 'vase' },
    ]);
  });

  it('a taxon rule selects lines by matched taxons', () => {
    const result = applied(
      evaluatePromotion(
        promo([fixed], [{ type: 'taxon', taxonIds: ['roses', 'other'] }]),
        code,
        ctx({ lines }),
      ),
    );
    expect(result.adjustments.map((a) => a.target)).toEqual([
      { kind: 'line', lineKey: 'rose' },
    ]);
  });

  it('product and taxon rules together: a line must match both', () => {
    const result = applied(
      evaluatePromotion(
        promo(
          [fixed],
          [
            { type: 'product', productIds: ['p-rose', 'p-tulip'] },
            { type: 'taxon', taxonIds: ['roses'] },
          ],
        ),
        code,
        ctx({ lines }),
      ),
    );
    expect(result.adjustments.map((a) => a.target)).toEqual([
      { kind: 'line', lineKey: 'rose' },
    ]);
  });

  it('product and taxon rules with no common line: no eligible items', () => {
    expect(
      evaluatePromotion(
        promo(
          [fixed],
          [
            { type: 'product', productIds: ['p-vase'] },
            { type: 'taxon', taxonIds: ['roses'] },
          ],
        ),
        code,
        ctx({ lines }),
      ),
    ).toEqual({ applicable: false, reason: 'no_eligible_items' });
  });
});

describe('actions', () => {
  it('a line percent applies to the line amount', () => {
    const result = applied(
      evaluatePromotion(
        promo([{ type: 'line_discount', discount: { percent: 15 } }]),
        code,
        ctx({ lines: [line('a', 333n)] }),
      ),
    );
    expect(result.adjustments).toEqual([
      {
        source: 'promotion',
        sourceId: 'promo',
        label: 'SPRING10',
        target: { kind: 'line', lineKey: 'a' },
        amount: -50n,
      },
    ]);
  });

  it('a fixed line discount is per unit times quantity', () => {
    const result = applied(
      evaluatePromotion(
        promo([{ type: 'line_discount', discount: { amount: 200n } }]),
        code,
        ctx({ lines: [line('a', 1000n, 3)] }),
      ),
    );
    expect(result.adjustments[0]!.amount).toBe(-600n);
  });

  it('an order percent is taken from the lines after line discounts', () => {
    const result = applied(
      evaluatePromotion(
        promo([
          { type: 'line_discount', discount: { amount: 100n } },
          { type: 'order_discount', discount: { percent: 10 } },
        ]),
        code,
        ctx({ lines: [line('a', 1000n, 2), line('b', 500n)] }),
      ),
    );
    // lines: 2000 - 200 = 1800, plus 500 - 100 = 400; 10% of 2200 = 220
    expect(result.adjustments.map((a) => [a.target.kind, a.amount])).toEqual([
      ['line', -200n],
      ['line', -100n],
      ['order', -220n],
    ]);
  });

  it('a fixed line discount larger than the line adds 0 to the order base', () => {
    const result = applied(
      evaluatePromotion(
        promo(
          [
            { type: 'line_discount', discount: { amount: 900n } },
            { type: 'order_discount', discount: { percent: 10 } },
          ],
          [{ type: 'product', productIds: ['p-a'] }],
        ),
        code,
        ctx({ lines: [line('a', 500n), line('b', 1000n)] }),
      ),
    );
    // line a: 500 - 900 gives a base of 0 (not -400); line b: 1000 -> 10% = 100
    const order = result.adjustments.find((a) => a.target.kind === 'order');
    expect(order?.amount).toBe(-100n);
  });

  it('a fixed order discount is passed as requested (the calculator clamps)', () => {
    const result = applied(
      evaluatePromotion(
        promo([{ type: 'order_discount', discount: { amount: 5000n } }]),
        code,
        ctx({ lines: [line('a', 1000n)] }),
      ),
    );
    expect(result.adjustments).toHaveLength(1);
    expect(result.adjustments[0]!.amount).toBe(-5000n);
    const breakdown = calculatePrice({
      lines: [{ key: 'a', variantId: 'a', qty: 1, unitPrice: 1000n }],
      adjustments: result.adjustments,
    });
    expect(breakdown.total).toBe(0n);
  });

  it('rounds a percent half up', () => {
    const percentAdjustment = (price: bigint, percent: number) =>
      applied(
        evaluatePromotion(
          promo([{ type: 'order_discount', discount: { percent } }]),
          code,
          ctx({ lines: [line('a', price)] }),
        ),
      ).adjustments;
    expect(percentAdjustment(333n, 15)[0]!.amount).toBe(-50n);
    expect(percentAdjustment(5n, 10)[0]!.amount).toBe(-1n);
    expect(percentAdjustment(4n, 10)).toEqual([]);
    expect(percentAdjustment(1000n, 100)[0]!.amount).toBe(-1000n);
  });

  it('leaves out a discount that rounds to zero', () => {
    const result = applied(
      evaluatePromotion(
        promo([{ type: 'line_discount', discount: { percent: 10 } }]),
        code,
        ctx({ lines: [line('a', 4n)] }),
      ),
    );
    expect(result.adjustments).toEqual([]);
  });

  it('flags free shipping without a cart adjustment', () => {
    const result = applied(
      evaluatePromotion(promo([{ type: 'free_shipping' }]), code, ctx()),
    );
    expect(result.freeShipping).toBe(true);
    expect(result.adjustments).toEqual([]);
    expect(
      applied(evaluatePromotion(promo([percentOrder]), code, ctx()))
        .freeShipping,
    ).toBe(false);
  });
});

describe('freeShippingAdjustment', () => {
  const free = evaluatePromotion(
    promo([{ type: 'free_shipping' }]),
    code,
    ctx(),
  );

  it('takes off the whole delivery cost', () => {
    expect(
      freeShippingAdjustment(free, 'promo', 'FREEDELIVERY', 15000n),
    ).toEqual({
      source: 'promotion',
      sourceId: 'promo',
      label: 'FREEDELIVERY',
      target: { kind: 'shipment' },
      amount: -15000n,
    });
  });

  it('is null for a free delivery, a promotion without it, or a refusal', () => {
    expect(freeShippingAdjustment(free, 'promo', 'X', 0n)).toBeNull();
    const other = evaluatePromotion(promo([percentOrder]), code, ctx());
    expect(freeShippingAdjustment(other, 'promo', 'X', 100n)).toBeNull();
    const refused = evaluatePromotion(
      promo([{ type: 'free_shipping' }], [], { active: false }),
      code,
      ctx(),
    );
    expect(freeShippingAdjustment(refused, 'promo', 'X', 100n)).toBeNull();
  });
});

describe('percentOf', () => {
  it('rounds half up and ignores a non-positive base', () => {
    expect(percentOf(333n, 15)).toBe(50n);
    expect(percentOf(5n, 10)).toBe(1n);
    expect(percentOf(4n, 10)).toBe(0n);
    expect(percentOf(0n, 50)).toBe(0n);
    expect(percentOf(-10n, 50)).toBe(0n);
  });
});

describe('definition validation', () => {
  const run = (actions: PromotionAction[], rules: PromotionRule[] = []) =>
    evaluatePromotion(promo(actions, rules), code, ctx());

  it.each([0, 101, 1.5, -5])('rejects a percent of %s', (percent) => {
    expect(() =>
      run([{ type: 'order_discount', discount: { percent } }]),
    ).toThrow('percent');
    expect(() =>
      run([{ type: 'line_discount', discount: { percent } }]),
    ).toThrow('percent');
  });

  it('rejects a non-positive fixed amount', () => {
    expect(() =>
      run([{ type: 'order_discount', discount: { amount: 0n } }]),
    ).toThrow('fixed discount');
    expect(() =>
      run([{ type: 'line_discount', discount: { amount: -1n } }]),
    ).toThrow('fixed discount');
  });

  it('rejects a repeated action type', () => {
    expect(() => run([percentOrder, percentOrder])).toThrow('repeated');
  });

  it('rejects a zero minimum total', () => {
    expect(() =>
      run([percentOrder], [{ type: 'item_total', minAmount: 0n }]),
    ).toThrow('minimum');
  });
});
