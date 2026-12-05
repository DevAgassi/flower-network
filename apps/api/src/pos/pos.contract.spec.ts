import { describe, expect, it } from 'vitest';
import { STAFF_ORDER_EVENTS } from '../orders/orders.contract.js';
import {
  idempotencyKeySchema,
  posProductsQuerySchema,
  posSaleRequestSchema,
} from './pos.contract.js';

const V1 = '0190a5b0-0000-7000-8000-000000000001';
const V2 = '0190a5b0-0000-7000-8000-000000000002';
const LOCATION = '0190a5b0-0000-7000-8000-0000000000aa';

const sale = (overrides: object = {}) => ({
  locationId: LOCATION,
  lines: [{ variantId: V1, qty: 3 }],
  paymentMethod: 'pos_cash',
  expectedTotal: '36000',
  ...overrides,
});

describe('posSaleRequestSchema', () => {
  it('parses a ticket and turns the expected total into a bigint', () => {
    const parsed = posSaleRequestSchema.parse(sale());
    expect(parsed.expectedTotal).toBe(36000n);
  });

  it('refuses a variant twice', () => {
    const lines = [
      { variantId: V1, qty: 1 },
      { variantId: V1, qty: 2 },
    ];
    expect(posSaleRequestSchema.safeParse(sale({ lines })).success).toBe(false);
  });

  it('accepts 100 lines and refuses 0 or 101', () => {
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        variantId: `0190a5b0-0000-7000-8000-${String(i + 1).padStart(12, '0')}`,
        qty: 1,
      }));
    expect(
      posSaleRequestSchema.safeParse(sale({ lines: many(100) })).success,
    ).toBe(true);
    expect(
      posSaleRequestSchema.safeParse(sale({ lines: many(101) })).success,
    ).toBe(false);
    expect(posSaleRequestSchema.safeParse(sale({ lines: [] })).success).toBe(
      false,
    );
  });

  it.each([0, 1001, 1.5])('refuses qty %s', (qty) => {
    const lines = [{ variantId: V2, qty }];
    expect(posSaleRequestSchema.safeParse(sale({ lines })).success).toBe(false);
  });

  it('takes only the counter payment methods', () => {
    expect(
      posSaleRequestSchema.safeParse(sale({ paymentMethod: 'online_card' }))
        .success,
    ).toBe(false);
    expect(
      posSaleRequestSchema.safeParse(sale({ paymentMethod: 'pos_card' }))
        .success,
    ).toBe(true);
  });

  it('needs a non-negative integer expected total', () => {
    expect(
      posSaleRequestSchema.safeParse(sale({ expectedTotal: '-1' })).success,
    ).toBe(false);
    expect(
      posSaleRequestSchema.safeParse(sale({ expectedTotal: '1.5' })).success,
    ).toBe(false);
    expect(
      posSaleRequestSchema.safeParse(sale({ expectedTotal: undefined }))
        .success,
    ).toBe(false);
  });
});

describe('idempotencyKeySchema', () => {
  it('is a UUID', () => {
    expect(idempotencyKeySchema.safeParse(V1).success).toBe(true);
    expect(idempotencyKeySchema.safeParse('not-a-key').success).toBe(false);
    expect(idempotencyKeySchema.safeParse(undefined).success).toBe(false);
  });
});

describe('posProductsQuerySchema', () => {
  it('defaults the page size and trims q', () => {
    expect(posProductsQuerySchema.parse({ q: '  rose ' })).toEqual({
      q: 'rose',
      limit: 50,
    });
  });
});

describe('staff order events', () => {
  it('does not let staff send sell through /transitions', () => {
    expect(STAFF_ORDER_EVENTS).not.toContain('sell');
  });
});
