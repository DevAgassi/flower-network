import type { ApiSchemas } from '@flower/api-client';
import { describe, expect, it } from 'vitest';
import { cappedQty, cartWriteError, toCartView } from './cart-logic';

describe('cappedQty', () => {
  it('adds and caps at 99', () => {
    expect(cappedQty(0, 3)).toBe(3);
    expect(cappedQty(5, 2)).toBe(7);
    expect(cappedQty(98, 5)).toBe(99);
    expect(cappedQty(99, 1)).toBe(99);
  });

  it('never goes below 1', () => {
    expect(cappedQty(0, 0)).toBe(1);
  });
});

describe('cartWriteError', () => {
  it('maps item write refusals', () => {
    expect(cartWriteError('item', 409)).toBe('line_limit');
    expect(cartWriteError('item', 400)).toBe('not_available');
    expect(cartWriteError('item', 500)).toBeNull();
  });

  it('maps location write refusals', () => {
    expect(cartWriteError('location', 404)).toBe('location_unavailable');
    expect(cartWriteError('location', 500)).toBeNull();
  });
});

describe('toCartView', () => {
  const money = (a: string) => `#${a}`;
  const cart: ApiSchemas['Cart'] = {
    locationId: null,
    expiresAt: '2030-01-01T00:00:00.000Z',
    items: [
      {
        variantId: 'v1',
        productId: 'p1',
        productName: 'Rose',
        sku: 'R1',
        qty: 2,
        unitPrice: '100',
        amount: '200',
        total: '200',
        availableQty: null,
        issues: [],
      },
      {
        variantId: 'v2',
        productId: 'p2',
        productName: 'Tulip',
        sku: 'T1',
        qty: 1,
        unitPrice: null,
        amount: null,
        total: null,
        availableQty: null,
        issues: ['unpriced'],
      },
    ],
    itemTotal: '200',
    adjustmentTotal: '0',
    promoTotal: '0',
    shipmentTotal: '0',
    total: '200',
    issues: [],
    checkoutReady: true,
  };

  it('formats every money value and keeps null as null', () => {
    const view = toCartView(cart, money);
    expect(view.totalText).toBe('#200');
    expect(view.items[0]).toMatchObject({
      unitPriceText: '#100',
      amountText: '#200',
      totalText: '#200',
    });
    expect(view.items[1].unitPriceText).toBeNull();
  });
});
