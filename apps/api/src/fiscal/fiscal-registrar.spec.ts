import { describe, expect, it } from 'vitest';
import { fiscalQueueKey } from './fiscal-provider.js';
import {
  fiscalRetryDelayMs,
  queueOf,
  queueOfMessage,
  toProviderInput,
} from './fiscal-registrar.service.js';
import type { FiscalDocument } from './fiscal.schema.js';

const cashier = { id: 'u1', name: 'Anna' };

function row(over: Partial<FiscalDocument>): FiscalDocument {
  return {
    id: 'd1',
    seq: 1n,
    register: 'counter',
    locationId: 'l1',
    cashShiftId: 's1',
    onlineShiftId: null,
    kind: 'shift_open',
    state: 'pending',
    provider: 'stub',
    method: null,
    amount: null,
    cashRounding: 0n,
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
      register: 'counter',
      documentId: 'd1',
      locationId: 'l1',
      shiftId: 's1',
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
      paymentProvider: null,
      paymentRef: null,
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

  it('maps the cash rounding and its step of a cash receipt', () => {
    const input = toProviderInput(
      row({
        kind: 'sale',
        method: 'cash',
        amount: 12_345n,
        cashRounding: 5n,
        payload: {
          orderNumber: 'A-2',
          cashRoundingStep: 50,
          lines: [
            {
              kind: 'item',
              name: 'A',
              sku: null,
              quantity: 1,
              amount: '12345',
            },
          ],
        },
      }),
      cashier,
      'UAH',
      null,
    );
    expect(input).toMatchObject({ cashRounding: 5n, cashRoundingStep: 50 });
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

  it('rejects a counter document without a cashier', () => {
    expect(() => toProviderInput(row({}), null, 'UAH', null)).toThrow();
  });
});

const onlineSale = {
  register: 'online' as const,
  locationId: 'l1',
  cashShiftId: null,
  onlineShiftId: 'o1',
  userId: null,
  kind: 'sale' as const,
  method: 'card' as const,
  amount: 1500n,
  payload: {
    orderNumber: 'A-7',
    lines: [
      {
        kind: 'item' as const,
        name: 'Tulips',
        sku: null,
        quantity: 5,
        amount: '1500',
      },
    ],
    paymentProvider: 'liqpay',
    paymentRef: 'lp-1',
  },
};

describe('toProviderInput, online register', () => {
  it('maps an online sale without a store or a cashier', () => {
    const input = toProviderInput(row(onlineSale), cashier, 'UAH', null);
    expect(input).toMatchObject({
      kind: 'sale',
      register: 'online',
      locationId: null,
      shiftId: 'o1',
      cashier: null,
      method: 'card',
      amount: 1500n,
      paymentProvider: 'liqpay',
      paymentRef: 'lp-1',
    });
  });

  it('opens an online shift with no opening cash', () => {
    const input = toProviderInput(
      row({
        register: 'online',
        locationId: null,
        cashShiftId: null,
        onlineShiftId: 'o1',
        userId: null,
        payload: { openingCash: '500' },
      }),
      null,
      'UAH',
      null,
    );
    expect(input).toMatchObject({
      kind: 'shift_open',
      register: 'online',
      shiftId: 'o1',
      openingCash: 0n,
    });
  });

  it('rejects an online service receipt and an online document without a shift', () => {
    expect(() =>
      toProviderInput(
        row({ ...onlineSale, kind: 'cash_in', method: null, payload: {} }),
        null,
        'UAH',
        null,
      ),
    ).toThrow();
    expect(() =>
      toProviderInput(
        row({ ...onlineSale, onlineShiftId: null }),
        null,
        'UAH',
        null,
      ),
    ).toThrow();
  });
});

describe('queues', () => {
  it('puts counter documents in their store queue and online ones in one queue', () => {
    expect(queueOf({ register: 'counter', locationId: 'l1' })).toEqual({
      register: 'counter',
      locationId: 'l1',
    });
    expect(queueOf({ register: 'online', locationId: 'l1' })).toEqual({
      register: 'online',
    });
    expect(queueOf({ register: 'online', locationId: null })).toEqual({
      register: 'online',
    });
    expect(() => queueOf({ register: 'counter', locationId: null })).toThrow();
  });

  it('reads messages written before FSC-02 as counter messages', () => {
    expect(queueOfMessage({ locationId: 'l1', documentId: 'd1' })).toEqual({
      register: 'counter',
      locationId: 'l1',
    });
    expect(
      queueOfMessage({
        register: 'online',
        locationId: null,
        documentId: 'd1',
      }),
    ).toEqual({ register: 'online' });
  });

  it('keys a counter queue by its store, as in FSC-01', () => {
    expect(fiscalQueueKey({ register: 'counter', locationId: 'l1' })).toBe(
      'l1',
    );
    expect(fiscalQueueKey({ register: 'online' })).toBe('online');
  });
});
