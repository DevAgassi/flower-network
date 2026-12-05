import type { VariantSummary } from '../catalog/catalog.service.js';
import type { Quote } from '../pricing/price-calculator.service.js';
import { calculatePrice } from '../pricing/price-calculation.js';
import { buildOrderRows } from './order-snapshot.js';
import { randomOrderNumber } from './orders.service.js';

const summary = (id: string, sku: string, name: string): VariantSummary => ({
  id,
  sku,
  productId: `p-${id}`,
  productName: name,
  isMaster: true,
  deleted: false,
});

const summaries = new Map([
  ['v1', summary('v1', 'ROSE-1', 'Rose')],
  ['v2', summary('v2', 'TUL-1', 'Tulip')],
]);
const contact = { name: 'Olena', phone: '+380 44 000 00 00' };

function quote(
  adjustments: Parameters<typeof calculatePrice>[0]['adjustments'] = [],
): Quote {
  return {
    ...calculatePrice({
      lines: [
        { key: 'v1', variantId: 'v1', qty: 3, unitPrice: 12000n },
        { key: 'v2', variantId: 'v2', qty: 2, unitPrice: 4550n },
      ],
      adjustments,
    }),
    unpriced: [],
  };
}

describe('buildOrderRows for a counter sale', () => {
  it('leaves the contact empty', () => {
    const rows = buildOrderRows({ quote: quote(), summaries, contact: null });
    expect(rows.order).toMatchObject({
      contactName: null,
      contactPhone: null,
      contactEmail: null,
      total: 45100n,
    });
  });
});

describe('buildOrderRows', () => {
  it('snapshots name, SKU and price per line and copies the totals', () => {
    const rows = buildOrderRows({ quote: quote(), summaries, contact });

    expect(rows.items).toEqual([
      {
        key: 'v1',
        row: {
          variantId: 'v1',
          productName: 'Rose',
          sku: 'ROSE-1',
          qty: 3,
          unitPrice: 12000n,
          amount: 36000n,
          adjustmentTotal: 0n,
          total: 36000n,
        },
      },
      expect.objectContaining({
        key: 'v2',
        row: expect.objectContaining({ sku: 'TUL-1', amount: 9100n }),
      }),
    ]);
    expect(rows.order).toEqual({
      contactName: 'Olena',
      contactPhone: '+380 44 000 00 00',
      contactEmail: null,
      itemTotal: 45100n,
      adjustmentTotal: 0n,
      promoTotal: 0n,
      shipmentTotal: 0n,
      total: 45100n,
    });
    expect(rows.adjustments).toEqual([]);
  });

  it('keeps line and order adjustments with their applied (clamped) amount', () => {
    const rows = buildOrderRows({
      quote: quote([
        {
          source: 'promotion',
          sourceId: 'promo-1',
          label: 'Rose -50%',
          target: { kind: 'line', lineKey: 'v1' },
          amount: -18000n,
        },
        {
          source: 'manual',
          sourceId: null,
          label: 'Goodwill',
          target: { kind: 'order' },
          amount: -999999n,
        },
      ]),
      summaries,
      contact,
    });

    expect(rows.adjustments).toEqual([
      {
        lineKey: 'v1',
        onShipment: false,
        row: {
          sourceType: 'promotion',
          sourceId: 'promo-1',
          label: 'Rose -50%',
          amount: -18000n,
          requestedAmount: -18000n,
        },
      },
      {
        lineKey: null,
        onShipment: false,
        row: {
          sourceType: 'manual',
          sourceId: null,
          label: 'Goodwill',
          // Only what was left after the line discount: 45100 - 18000.
          amount: -27100n,
          requestedAmount: -999999n,
        },
      },
    ]);
    expect(rows.items[0]!.row).toMatchObject({
      adjustmentTotal: -18000n,
      total: 18000n,
    });
    expect(rows.order).toMatchObject({
      adjustmentTotal: -45100n,
      promoTotal: -18000n,
      total: 0n,
    });
  });

  it('refuses what an order cannot hold yet', () => {
    expect(() =>
      buildOrderRows({
        quote: { ...quote(), unpriced: ['v3'] },
        summaries,
        contact,
      }),
    ).toThrow(/Unpriced/);
    expect(() =>
      buildOrderRows({
        quote: quote(),
        summaries: new Map([['v1', summaries.get('v1')!]]),
        contact,
      }),
    ).toThrow(/No summary for variant v2/);
  });

  it('keeps the delivery cost as a shipment adjustment in the totals', () => {
    const rows = buildOrderRows({
      quote: quote([
        {
          source: 'shipping',
          sourceId: null,
          label: 'Delivery',
          target: { kind: 'shipment' },
          amount: 15000n,
        },
      ]),
      summaries,
      contact,
    });
    expect(rows.adjustments).toEqual([
      {
        lineKey: null,
        onShipment: true,
        row: {
          sourceType: 'shipping',
          sourceId: null,
          label: 'Delivery',
          amount: 15000n,
          requestedAmount: 15000n,
        },
      },
    ]);
    expect(rows.order).toMatchObject({
      shipmentTotal: 15000n,
      adjustmentTotal: 0n,
      total: 45100n + 15000n,
    });
  });
});

describe('randomOrderNumber', () => {
  it('is R and 9 digits', () => {
    for (let i = 0; i < 200; i++) {
      expect(randomOrderNumber()).toMatch(/^R[0-9]{9}$/);
    }
  });
});
