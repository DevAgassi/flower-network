import { BadRequestException } from '@nestjs/common';
import {
  createGoodsReceiptRequestSchema,
  updateGoodsReceiptRequestSchema,
} from './goods-receipts.contract.js';
import {
  assertNotFuture,
  formatReceiptNumber,
  lineTotal,
  receiptTotal,
} from './receipt-lines.js';

const variantId = '0190f3a0-0000-7000-8000-000000000001';
const other = '0190f3a0-0000-7000-8000-000000000002';
const base = {
  supplierId: '0190f3a0-0000-7000-8000-0000000000a1',
  locationId: '0190f3a0-0000-7000-8000-0000000000b1',
};

describe('receipt totals', () => {
  it('sums lines exactly above 2^53', () => {
    const line = { qty: 1_000_000, unitCost: 10_000_000_000n };
    expect(lineTotal(line)).toBe(10_000_000_000_000_000n);
    expect(receiptTotal([line, { qty: 1, unitCost: 1n }])).toBe(
      10_000_000_000_000_001n,
    );
    expect(receiptTotal([])).toBe(0n);
  });

  it('formats the number', () => {
    expect(formatReceiptNumber(42)).toBe('GR-42');
  });
});

describe('assertNotFuture', () => {
  const now = new Date('2026-01-01T12:00:00Z');

  it('accepts past, now and empty', () => {
    expect(() => assertNotFuture(undefined, now)).not.toThrow();
    expect(() => assertNotFuture(null, now)).not.toThrow();
    expect(() => assertNotFuture(now, now)).not.toThrow();
  });

  it('rejects the future', () => {
    expect(() =>
      assertNotFuture(new Date('2026-01-01T12:00:01Z'), now),
    ).toThrow(BadRequestException);
  });
});

describe('goods receipt contract', () => {
  const line = { variantId, qty: 2, unitCost: '150' };

  it('parses the cost into a bigint', () => {
    const parsed = createGoodsReceiptRequestSchema.parse({
      ...base,
      items: [line],
    });
    expect(parsed.items[0].unitCost).toBe(150n);
  });

  it.each(['-1', '1.5', 'abc', '', '10000000001', '100000000000'])(
    'rejects cost %s',
    (unitCost) => {
      expect(
        createGoodsReceiptRequestSchema.safeParse({
          ...base,
          items: [{ ...line, unitCost }],
        }).success,
      ).toBe(false);
    },
  );

  it.each(['10000000000', '0'])('accepts cost %s', (unitCost) => {
    expect(
      createGoodsReceiptRequestSchema.safeParse({
        ...base,
        items: [{ ...line, unitCost }],
      }).success,
    ).toBe(true);
  });

  it.each([0, 1.5, 1_000_001])('rejects qty %s', (qty) => {
    expect(
      createGoodsReceiptRequestSchema.safeParse({
        ...base,
        items: [{ ...line, qty }],
      }).success,
    ).toBe(false);
  });

  it('rejects no lines, too many lines and duplicate variants', () => {
    const parse = (items: object[]) =>
      createGoodsReceiptRequestSchema.safeParse({ ...base, items }).success;
    expect(parse([])).toBe(false);
    expect(parse([line, { ...line, qty: 3 }])).toBe(false);
    expect(parse([line, { ...line, variantId: other }])).toBe(true);
    const many = Array.from({ length: 501 }, (_, i) => ({
      ...line,
      variantId: `0190f3a0-0000-7000-8000-${String(i).padStart(12, '0')}`,
    }));
    expect(parse(many)).toBe(false);
    expect(parse(many.slice(0, 500))).toBe(true);
  });

  it('rejects an empty patch and accepts null to clear a field', () => {
    expect(updateGoodsReceiptRequestSchema.safeParse({}).success).toBe(false);
    expect(
      updateGoodsReceiptRequestSchema.safeParse({
        note: null,
        receivedAt: null,
        supplierDocument: null,
      }).success,
    ).toBe(true);
  });
});
