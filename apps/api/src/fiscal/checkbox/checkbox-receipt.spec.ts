import { describe, expect, it } from 'vitest';
import {
  type FiscalReceipt,
  PermanentFiscalError,
} from '../fiscal-provider.js';
import type { ReceiptLine } from '../receipt-lines.js';
import {
  checkboxGoodsSum,
  serviceBody,
  toCheckboxGoods,
  toCheckboxSellBody,
  toCheckboxServiceBody,
} from './checkbox-receipt.js';

const item = (
  amount: bigint,
  quantity: number,
  extra: Partial<ReceiptLine> = {},
): ReceiptLine => ({
  kind: 'item',
  name: 'Троянда',
  sku: 'ROSE-1',
  quantity,
  amount,
  ...extra,
});

const plain = { isReturn: false, taxCodes: [] };

// The cast: spreading a partial over a union of register variants does not
// narrow, and the tests only switch whole variants.
const sale = (extra: Partial<FiscalReceipt> = {}): FiscalReceipt =>
  ({
    kind: 'sale',
    register: 'counter',
    locationId: 'l1',
    documentId: '0193f1a0-0000-7000-8000-000000000001',
    shiftId: 's1',
    cashier: { id: 'u1', name: 'Anna' },
    occurredAt: new Date('2026-12-13T10:00:00Z'),
    currency: 'UAH',
    method: 'cash',
    amount: 30000n,
    cashRounding: 0n,
    cashRoundingStep: null,
    orderNumber: 'R1',
    lines: [item(30000n, 3)],
    relatedProviderRef: null,
    paymentProvider: null,
    paymentRef: null,
    ...extra,
  }) as FiscalReceipt;

describe('toCheckboxGoods', () => {
  it('sends an even line as one good at its piece price', () => {
    expect(toCheckboxGoods([item(30000n, 3)], plain)).toEqual([
      {
        good: { code: 'ROSE-1', name: 'Троянда', price: 10000 },
        quantity: 3000,
      },
    ]);
  });

  it('splits an uneven line into two goods that add up exactly', () => {
    const goods = toCheckboxGoods([item(10000n, 3)], plain);
    expect(goods).toEqual([
      {
        good: { code: 'ROSE-1', name: 'Троянда', price: 3334 },
        quantity: 1000,
      },
      {
        good: { code: 'ROSE-1', name: 'Троянда', price: 3333 },
        quantity: 2000,
      },
    ]);
    expect(checkboxGoodsSum(goods)).toBe(10000n);
  });

  it('sends a line worth less than its pieces as one set', () => {
    expect(toCheckboxGoods([item(2n, 3)], plain)).toEqual([
      {
        good: { code: 'ROSE-1', name: 'Троянда, 3 шт.', price: 2 },
        quantity: 1000,
      },
    ]);
  });

  it('adds up for every amount and quantity', () => {
    for (let quantity = 1; quantity <= 12; quantity++) {
      for (let amount = 1n; amount <= 60n; amount++) {
        const goods = toCheckboxGoods([item(amount, quantity)], plain);
        expect(checkboxGoodsSum(goods)).toBe(amount);
        for (const g of goods) expect(g.good.price).toBeGreaterThan(0);
      }
    }
  });

  it('leaves out lines worth 0', () => {
    expect(toCheckboxGoods([item(0n, 1), item(500n, 1)], plain)).toHaveLength(
      1,
    );
  });

  it('names delivery and lines without a name or SKU', () => {
    const goods = toCheckboxGoods(
      [
        { kind: 'shipping', name: '', sku: null, quantity: 1, amount: 5000n },
        item(100n, 1, { name: '  ', sku: null }),
      ],
      plain,
    );
    expect(goods.map((g) => [g.good.code, g.good.name])).toEqual([
      ['DELIVERY', 'Доставка'],
      ['ITEM', 'Товар'],
    ]);
  });

  it('marks return goods and adds the tax codes', () => {
    expect(
      toCheckboxGoods([item(100n, 1)], { isReturn: true, taxCodes: [1, 'Б'] }),
    ).toEqual([
      {
        good: { code: 'ROSE-1', name: 'Троянда', price: 100, tax: [1, 'Б'] },
        quantity: 1000,
        is_return: true,
      },
    ]);
  });

  it('refuses a negative amount and a bad quantity', () => {
    expect(() => toCheckboxGoods([item(-1n, 1)], plain)).toThrow(/negative/);
    expect(() => toCheckboxGoods([item(1n, 0)], plain)).toThrow(/quantity/);
    expect(() => toCheckboxGoods([item(1n, 1.5)], plain)).toThrow(/quantity/);
  });
});

describe('toCheckboxSellBody', () => {
  it('maps a counter cash sale', () => {
    expect(toCheckboxSellBody(sale(), { taxCodes: [] })).toEqual({
      id: '0193f1a0-0000-7000-8000-000000000001',
      cashier_name: 'Anna',
      goods: [
        {
          good: { code: 'ROSE-1', name: 'Троянда', price: 10000 },
          quantity: 3000,
        },
      ],
      payments: [{ type: 'CASH', value: 30000 }],
      footer: 'Замовлення R1',
    });
  });

  it('sends ROUND_50 and the rounded cash payment', () => {
    const body = toCheckboxSellBody(
      sale({
        amount: 12345n,
        lines: [item(12345n, 1)],
        cashRounding: 5n,
        cashRoundingStep: 50,
      }),
      { taxCodes: [] },
    );
    expect(body.rounding_mode).toBe('ROUND_50');
    expect(body.payments).toEqual([{ type: 'CASH', value: 12350 }]);
    expect(checkboxGoodsSum(body.goods)).toBe(12345n);
  });

  it('sends ROUND_10 and a payment rounded down', () => {
    const body = toCheckboxSellBody(
      sale({
        amount: 12343n,
        lines: [item(12343n, 1)],
        cashRounding: -3n,
        cashRoundingStep: 10,
      }),
      { taxCodes: [] },
    );
    expect(body.rounding_mode).toBe('ROUND_10');
    expect(body.payments).toEqual([{ type: 'CASH', value: 12340 }]);
  });

  it('sends no rounding mode for a cash shift without a step or a card', () => {
    expect(toCheckboxSellBody(sale(), { taxCodes: [] })).not.toHaveProperty(
      'rounding_mode',
    );
    const card = toCheckboxSellBody(
      sale({ method: 'card', cashRoundingStep: 50 }),
      { taxCodes: [] },
    );
    expect(card).not.toHaveProperty('rounding_mode');
    expect(card.payments[0].value).toBe(30000);
  });

  it('fails permanently for a step Checkbox has no mode for', () => {
    expect(() =>
      toCheckboxSellBody(sale({ cashRoundingStep: 25 }), { taxCodes: [] }),
    ).toThrow(PermanentFiscalError);
  });

  it('labels a counter card payment', () => {
    expect(
      toCheckboxSellBody(sale({ method: 'card' }), { taxCodes: [] }).payments,
    ).toEqual([{ type: 'CASHLESS', value: 30000, label: 'Картка' }]);
  });

  it('maps an online return linked to its sale, without a cashier', () => {
    const body = toCheckboxSellBody(
      sale({
        kind: 'return',
        register: 'online',
        locationId: null,
        cashier: null,
        method: 'card',
        amount: 10000n,
        lines: [item(10000n, 3)],
        relatedProviderRef: 'sale-1',
        paymentProvider: 'liqpay',
        paymentRef: 'p1',
      }),
      { taxCodes: [] },
    );
    expect(body.cashier_name).toBeUndefined();
    expect(body.related_receipt_id).toBe('sale-1');
    expect(body.payments).toEqual([
      { type: 'CASHLESS', value: 10000, label: 'Інтернет еквайринг' },
    ]);
    expect(body.goods.every((g) => g.is_return)).toBe(true);
    expect(checkboxGoodsSum(body.goods)).toBe(10000n);
  });

  it('sends a return of an unregistered sale without a link', () => {
    const body = toCheckboxSellBody(sale({ kind: 'return' }), {
      taxCodes: [],
    });
    expect(body).not.toHaveProperty('related_receipt_id');
  });

  it('refuses lines that do not add up to the amount', () => {
    expect(() =>
      toCheckboxSellBody(sale({ amount: 30001n }), { taxCodes: [] }),
    ).toThrow(/do not add up/);
    expect(() =>
      toCheckboxSellBody(sale({ lines: [item(0n, 1)] }), { taxCodes: [] }),
    ).toThrow(/do not add up/);
  });
});

describe('service receipts', () => {
  const base = {
    register: 'counter' as const,
    locationId: 'l1',
    documentId: 'd1',
    shiftId: 's1',
    cashier: null,
    occurredAt: new Date(),
    currency: 'UAH',
  };

  it('puts cash in as a positive and cash out as a negative value', () => {
    expect(
      toCheckboxServiceBody({ ...base, kind: 'cash_in', amount: 500n }),
    ).toEqual({ id: 'd1', payment: { type: 'CASH', value: 500 } });
    expect(
      toCheckboxServiceBody({ ...base, kind: 'cash_out', amount: 500n }),
    ).toEqual({ id: 'd1', payment: { type: 'CASH', value: -500 } });
  });

  it('refuses a zero amount', () => {
    expect(() => serviceBody('d1', 0n)).toThrow(/must not be 0/);
  });
});
