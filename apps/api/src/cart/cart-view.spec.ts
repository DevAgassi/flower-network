import { describe, expect, it } from 'vitest';
import { calculatePrice } from '../pricing/price-calculation.js';
import type { Quote } from '../pricing/price-calculator.service.js';
import type { PromotionCheck } from '../pricing/promotions.service.js';
import {
  buildCartView,
  cartRevision,
  type CartViewInput,
} from './cart-view.js';

const expiresAt = new Date('2026-12-30T10:00:00Z');
const summaries = new Map(
  ['rose', 'vase', 'card'].map((id) => [
    id,
    {
      productId: `p-${id}`,
      productName: `Product ${id}`,
      sku: id.toUpperCase(),
    },
  ]),
);

/** A quote as `PriceCalculator.quote` returns it for the given priced lines. */
function quoteOf(
  lines: { id: string; qty: number; unitPrice: bigint }[],
  unpriced: string[] = [],
): Quote {
  const breakdown = calculatePrice({
    lines: lines.map((l) => ({
      key: l.id,
      variantId: l.id,
      qty: l.qty,
      unitPrice: l.unitPrice,
    })),
    adjustments: [],
  });
  return { ...breakdown, unpriced };
}

function input(overrides: Partial<CartViewInput> = {}): CartViewInput {
  return {
    cart: {
      id: 'cart',
      locationId: 'store',
      couponCodeId: null,
      expiresAt,
      items: [
        { variantId: 'rose', qty: 3 },
        { variantId: 'vase', qty: 1 },
      ],
    },
    visible: new Set(['rose', 'vase']),
    summaries,
    store: 'active',
    available: new Map([
      ['rose', 10],
      ['vase', 1],
    ]),
    quote: quoteOf([
      { id: 'rose', qty: 3, unitPrice: 12_000n },
      { id: 'vase', qty: 1, unitPrice: 50_000n },
    ]),
    ...overrides,
  };
}

describe('cartRevision', () => {
  const line = (
    variantId: string,
    qty = 1,
    unitPrice: bigint | null = 100n,
  ) => ({
    variantId,
    qty,
    unitPrice,
    total: unitPrice === null ? null : unitPrice * BigInt(qty),
  });
  const coupon = {
    code: 'SPRING10',
    status: 'applied',
    reason: null,
    freeShipping: false,
  } as const;
  const base = {
    locationId: 'store',
    items: [line('rose', 2), line('vase')],
    coupon: null,
    total: 300n,
  };

  it('stays the same for the same cart, whatever the order of the lines', () => {
    const revision = cartRevision(base);

    expect(revision).toMatch(/^[\w-]{22}$/);
    expect(cartRevision({ ...base, items: [...base.items].reverse() })).toBe(
      revision,
    );
  });

  it.each([
    ['the store', { locationId: 'other' }],
    ['a quantity', { items: [line('rose', 3), line('vase')] }],
    ['a price', { items: [line('rose', 2, 101n), line('vase')] }],
    ['a lost price', { items: [line('rose', 2, null), line('vase')] }],
    ['a removed line', { items: [line('rose', 2)] }],
    ['another variant', { items: [line('rose', 2), line('card')] }],
    ['the coupon', { coupon }],
    ['the total', { total: 299n }],
  ])('changes with %s', (_what, change) => {
    expect(cartRevision({ ...base, ...change })).not.toBe(cartRevision(base));
  });

  it('changes when the coupon gives free delivery or stops applying', () => {
    const applied = cartRevision({ ...base, coupon });

    expect(
      cartRevision({ ...base, coupon: { ...coupon, freeShipping: true } }),
    ).not.toBe(applied);
    expect(
      cartRevision({
        ...base,
        coupon: { ...coupon, status: 'not_applicable', reason: 'expired' },
      }),
    ).not.toBe(applied);
  });

  it('is in the view and ignores names, stock and the expiry', () => {
    const view = buildCartView(input());
    const later = input();

    expect(view.id).toBe('cart');
    expect(
      buildCartView({
        ...later,
        cart: { ...later.cart, expiresAt: new Date('2027-01-30T10:00:00Z') },
        available: new Map([
          ['rose', 3],
          ['vase', 5],
        ]),
      }).revision,
    ).toBe(view.revision);
  });
});

describe('buildCartView', () => {
  it('shows a ready cart with the totals of the quote', () => {
    const view = buildCartView(input());

    expect(view).toMatchObject({
      locationId: 'store',
      expiresAt,
      itemTotal: 86_000n,
      total: 86_000n,
      adjustmentTotal: 0n,
      promoTotal: 0n,
      shipmentTotal: 0n,
      issues: [],
      checkoutReady: true,
    });
    expect(view.items).toEqual([
      {
        variantId: 'rose',
        productId: 'p-rose',
        productName: 'Product rose',
        sku: 'ROSE',
        qty: 3,
        unitPrice: 12_000n,
        amount: 36_000n,
        total: 36_000n,
        availableQty: 10,
        issues: [],
      },
      expect.objectContaining({ variantId: 'vase', availableQty: 1 }),
    ]);
  });

  it('keeps a line no longer sold in the list, out of the totals', () => {
    const view = buildCartView(
      input({
        visible: new Set(['vase']),
        quote: quoteOf([{ id: 'vase', qty: 1, unitPrice: 50_000n }]),
      }),
    );

    expect(view.items[0]).toMatchObject({
      variantId: 'rose',
      unitPrice: null,
      amount: null,
      total: null,
      issues: ['not_available'],
    });
    expect(view.total).toBe(50_000n);
    expect(view.checkoutReady).toBe(false);
  });

  it('reports a line whose price was removed, out of the totals', () => {
    const view = buildCartView(
      input({
        quote: quoteOf([{ id: 'rose', qty: 3, unitPrice: 12_000n }], ['vase']),
      }),
    );

    expect(view.items[1]).toMatchObject({
      unitPrice: null,
      issues: ['unpriced'],
    });
    expect(view.total).toBe(36_000n);
    expect(view.checkoutReady).toBe(false);
  });

  it('reports a stock shortage and keeps the line in the totals', () => {
    const view = buildCartView(
      input({
        available: new Map([['rose', 2]]),
      }),
    );

    expect(view.items[0]).toMatchObject({
      availableQty: 2,
      total: 36_000n,
      issues: ['insufficient_stock'],
    });
    // A variant missing from the availability map has 0 at the store.
    expect(view.items[1]).toMatchObject({
      availableQty: 0,
      issues: ['insufficient_stock'],
    });
    expect(view.total).toBe(86_000n);
    expect(view.checkoutReady).toBe(false);
  });

  it('requires a store and leaves availability unknown without one', () => {
    const base = input();
    const view = buildCartView({
      ...base,
      cart: { ...base.cart, locationId: null },
      store: 'none',
      available: null,
    });

    expect(view.issues).toEqual(['location_required']);
    expect(view.items.map((i) => i.availableQty)).toEqual([null, null]);
    expect(view.items.every((i) => !i.issues.length)).toBe(true);
    expect(view.checkoutReady).toBe(false);
  });

  it('reports a store that is no longer active', () => {
    const view = buildCartView(input({ store: 'inactive', available: null }));

    expect(view.issues).toEqual(['location_unavailable']);
    expect(view.checkoutReady).toBe(false);
  });

  it('reports an empty cart', () => {
    const base = input();
    const view = buildCartView({
      ...base,
      cart: { ...base.cart, items: [] },
      visible: new Set(),
      quote: quoteOf([]),
    });

    expect(view).toMatchObject({
      items: [],
      total: 0n,
      issues: ['empty'],
      checkoutReady: false,
    });
  });

  it('fails loudly when a line has no variant summary', () => {
    const base = input();
    expect(() =>
      buildCartView({
        ...base,
        cart: { ...base.cart, items: [{ variantId: 'ghost', qty: 1 }] },
      }),
    ).toThrow('No summary of variant ghost');
  });

  describe('coupon', () => {
    const lines = [
      { id: 'rose', qty: 3, unitPrice: 12_000n },
      { id: 'vase', qty: 1, unitPrice: 50_000n },
    ];
    const check = (
      evaluation: PromotionCheck['evaluation'],
    ): PromotionCheck => ({
      promotionId: 'promo',
      couponCodeId: 'coupon',
      code: 'SPRING10',
      evaluation,
    });

    it('has no coupon and no adjustments without a code', () => {
      const view = buildCartView(input());
      expect(view.coupon).toBeNull();
      expect(view.adjustments).toEqual([]);
    });

    it('shows an applied coupon with its discounts', () => {
      const breakdown = calculatePrice({
        lines: lines.map((l) => ({
          key: l.id,
          variantId: l.id,
          qty: l.qty,
          unitPrice: l.unitPrice,
        })),
        adjustments: [
          {
            source: 'promotion',
            sourceId: 'promo',
            label: 'SPRING10',
            target: { kind: 'line', lineKey: 'rose' },
            amount: -3_600n,
          },
          {
            source: 'promotion',
            sourceId: 'promo',
            label: 'SPRING10',
            target: { kind: 'order' },
            amount: -8_000n,
          },
        ],
      });
      const view = buildCartView(
        input({
          quote: { ...breakdown, unpriced: [] },
          promotion: check({
            applicable: true,
            adjustments: [],
            freeShipping: true,
          }),
        }),
      );

      expect(view.coupon).toEqual({
        code: 'SPRING10',
        status: 'applied',
        reason: null,
        freeShipping: true,
      });
      expect(view.promoTotal).toBe(-11_600n);
      expect(view.total).toBe(74_400n);
      expect(view.adjustments).toEqual([
        {
          label: 'SPRING10',
          amount: -3_600n,
          target: 'line',
          variantId: 'rose',
        },
        {
          label: 'SPRING10',
          amount: -8_000n,
          target: 'order',
          variantId: null,
        },
      ]);
      expect(view.checkoutReady).toBe(true);
    });

    it('marks a coupon that stopped applying and blocks checkout', () => {
      const view = buildCartView(
        input({
          promotion: check({ applicable: false, reason: 'min_total_not_met' }),
        }),
      );

      expect(view.coupon).toEqual({
        code: 'SPRING10',
        status: 'not_applicable',
        reason: 'min_total_not_met',
        freeShipping: false,
      });
      expect(view.issues).toEqual(['coupon_not_applicable']);
      expect(view.checkoutReady).toBe(false);
    });
  });
});
