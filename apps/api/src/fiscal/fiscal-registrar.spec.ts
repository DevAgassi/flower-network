import { describe, expect, it } from 'vitest';
import {
  fiscalRetryDelayMs,
  toProviderInput,
} from './fiscal-registrar.service.js';
import type { FiscalDocument } from './fiscal.schema.js';

const cashier = { id: 'u1', name: 'Anna' };

function row(over: Partial<FiscalDocument>): FiscalDocument {
  return {
    id: 'd1',
    seq: 1n,
    locationId: 'l1',
    cashShiftId: 's1',
    kind: 'shift_open',
    state: 'pending',
    provider: 'stub',
    method: null,
    amount: null,
    payload: {},
    orderId: null,
    paymentId: null,
    refundId: null,
    cashOperationId: null,
    relatedDocumentId: null,
    userId: 'u1',
    attempts: 0,
    lastError: null,
    nextAttemptAt: new Date(0),
    fiscalNumber: null,
    providerRef: null,
    receiptUrl: null,
    registeredAt: null,
    createdAt: new Date('2026-12-13T10:00:00Z'),
    updatedAt: new Date('2026-12-13T10:00:00Z'),
    ...over,
  };
}

describe('fiscalRetryDelayMs', () => {
  it('starts at 30 s, doubles and stops growing at 10 min', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 50].map(fiscalRetryDelayMs)).toEqual([
      30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000, 600_000,
    ]);
  });
});

describe('toProviderInput', () => {
  it('maps a shift open with its opening cash', () => {
    const input = toProviderInput(
      row({ payload: { openingCash: '150000' } }),
      cashier,
      'UAH',
      null,
    );
    expect(input).toEqual({
      kind: 'shift_open',
      documentId: 'd1',
      locationId: 'l1',
      cashShiftId: 's1',
      cashier,
      occurredAt: new Date('2026-12-13T10:00:00Z'),
      currency: 'UAH',
      openingCash: 150_000n,
    });
  });

  it('maps a service receipt', () => {
    const input = toProviderInput(
      row({ kind: 'cash_out', amount: 5_000n }),
      cashier,
      'UAH',
      null,
    );
    expect(input).toMatchObject({ kind: 'cash_out', amount: 5_000n });
  });

  it('maps a return with its lines and related sale', () => {
    const input = toProviderInput(
      row({
        kind: 'return',
        method: 'card',
        amount: 900n,
        payload: {
          orderNumber: 'A-100',
          lines: [
            {
              kind: 'item',
              name: 'Roses',
              sku: 'R1',
              quantity: 3,
              amount: '900',
            },
          ],
        },
        relatedDocumentId: 'd0',
      }),
      cashier,
      'UAH',
      'ref-0',
    );
    expect(input).toMatchObject({
      kind: 'return',
      method: 'card',
      amount: 900n,
      orderNumber: 'A-100',
      lines: [
        { kind: 'item', name: 'Roses', sku: 'R1', quantity: 3, amount: 900n },
      ],
      relatedProviderRef: 'ref-0',
    });
  });

  it('never gives a sale a related reference', () => {
    const input = toProviderInput(
      row({
        kind: 'sale',
        method: 'cash',
        amount: 1n,
        payload: {
          orderNumber: 'A-1',
          lines: [
            { kind: 'item', name: 'A', sku: null, quantity: 1, amount: '1' },
          ],
        },
      }),
      cashier,
      'UAH',
      'ref-x',
    );
    expect(input).toMatchObject({ relatedProviderRef: null });
  });

  it('rejects a receipt without lines, number, method or amount', () => {
    const sale = {
      kind: 'sale' as const,
      method: 'cash' as const,
      amount: 1n,
      payload: {
        orderNumber: 'A-1',
        lines: [
          {
            kind: 'item' as const,
            name: 'A',
            sku: null,
            quantity: 1,
            amount: '1',
          },
        ],
      },
    };
    const ok = () => toProviderInput(row(sale), cashier, 'UAH', null);
    expect(ok).not.toThrow();
    for (const broken of [
      { ...sale, payload: { orderNumber: 'A-1' } },
      { ...sale, payload: { lines: sale.payload.lines } },
      { ...sale, method: null },
      { ...sale, amount: null },
    ]) {
      expect(() =>
        toProviderInput(row(broken), cashier, 'UAH', null),
      ).toThrow();
    }
    expect(() =>
      toProviderInput(row({ kind: 'cash_in' }), cashier, 'UAH', null),
    ).toThrow();
  });
});
