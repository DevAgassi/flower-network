import {
  recalculateOrder,
  type TotalsAdjustment,
  type TotalsItem,
} from './order-totals.js';

const items: TotalsItem[] = [
  { id: 'i1', variantId: 'v1', qty: 2, unitPrice: 300n },
  { id: 'i2', variantId: 'v2', qty: 1, unitPrice: 200n },
];

const adj = (
  id: string,
  requestedAmount: bigint,
  rest: Partial<TotalsAdjustment> = {},
): TotalsAdjustment => ({
  id,
  orderItemId: null,
  shipmentId: null,
  sourceType: 'manual',
  sourceId: null,
  label: id,
  requestedAmount,
  ...rest,
});

describe('recalculateOrder', () => {
  it('has no adjustments: items and totals only', () => {
    const r = recalculateOrder(items, []);
    expect(r.items.get('i1')).toEqual({
      amount: 600n,
      adjustmentTotal: 0n,
      total: 600n,
    });
    expect(r.order).toEqual({
      itemTotal: 800n,
      adjustmentTotal: 0n,
      promoTotal: 0n,
      shipmentTotal: 0n,
      total: 800n,
    });
    expect(r.adjustments.size).toBe(0);
  });

  it('reproduces placed numbers: line promo, shipping with its discount', () => {
    const r = recalculateOrder(items, [
      adj('a1', -100n, { sourceType: 'promotion', orderItemId: 'i1' }),
      adj('a2', 150n, { sourceType: 'shipping', shipmentId: 's1' }),
      adj('a3', -50n, { sourceType: 'promotion', shipmentId: 's1' }),
    ]);
    expect(r.items.get('i1')).toEqual({
      amount: 600n,
      adjustmentTotal: -100n,
      total: 500n,
    });
    expect(r.adjustments.get('a3')).toBe(-50n);
    expect(r.order).toEqual({
      itemTotal: 800n,
      adjustmentTotal: -150n,
      promoTotal: -150n,
      shipmentTotal: 150n,
      total: 800n + 150n - 150n,
    });
  });

  it('grows a discount clamped at placement back after a charge', () => {
    // Requested -1000 on 800 of items: applied -800 at placement.
    const placed = recalculateOrder(items, [adj('d', -1000n)]);
    expect(placed.adjustments.get('d')).toBe(-800n);
    expect(placed.order.total).toBe(0n);

    const grown = recalculateOrder(items, [adj('d', -1000n), adj('c', 100n)]);
    expect(grown.adjustments.get('d')).toBe(-900n);
    expect(grown.adjustments.get('c')).toBe(100n);
    expect(grown.order).toMatchObject({ adjustmentTotal: -800n, total: 0n });
  });

  it('clamps a line discount at the line total', () => {
    const r = recalculateOrder(items, [adj('d', -500n, { orderItemId: 'i2' })]);
    expect(r.adjustments.get('d')).toBe(-200n);
    expect(r.items.get('i2')).toEqual({
      amount: 200n,
      adjustmentTotal: -200n,
      total: 0n,
    });
    expect(r.order.total).toBe(600n);
  });

  it('keeps the shipping discount independent of the order discount', () => {
    const r = recalculateOrder(items, [
      adj('ship', 100n, { sourceType: 'shipping', shipmentId: 's1' }),
      adj('shipOff', -500n, { sourceType: 'promotion', shipmentId: 's1' }),
      adj('all', -300n),
    ]);
    expect(r.adjustments.get('shipOff')).toBe(-100n);
    expect(r.adjustments.get('all')).toBe(-300n);
    expect(r.order).toMatchObject({
      shipmentTotal: 100n,
      adjustmentTotal: -400n,
      promoTotal: -100n,
      total: 800n + 100n - 400n,
    });
  });

  it('re-clamps an order discount lower when a line is removed', () => {
    const discount = adj('d', -1000n);
    const both = recalculateOrder(items, [discount]);
    expect(both.adjustments.get('d')).toBe(-800n);

    const remaining = items.filter((i) => i.id === 'i2');
    const removed = recalculateOrder(remaining, [discount]);
    expect(removed.adjustments.get('d')).toBe(-200n);
    expect(removed.order).toMatchObject({
      itemTotal: 200n,
      adjustmentTotal: -200n,
      total: 0n,
    });
  });

  it('leaves a line adjustment of the remaining line unaffected by a removal', () => {
    const lineDiscount = adj('l', -100n, { orderItemId: 'i2' });
    const remaining = items.filter((i) => i.id === 'i2');
    const r = recalculateOrder(remaining, [adj('d', -1000n), lineDiscount]);
    expect(r.adjustments.get('l')).toBe(-100n);
    expect(r.items.get('i2')).toEqual({
      amount: 200n,
      adjustmentTotal: -100n,
      total: 100n,
    });
    expect(r.adjustments.get('d')).toBe(-100n);
    expect(r.order.total).toBe(0n);
  });
});
