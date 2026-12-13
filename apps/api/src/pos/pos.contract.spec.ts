import { describe, expect, it } from 'vitest';
import { STAFF_ORDER_EVENTS } from '../orders/orders.contract.js';
import {
  cashOperationRequestSchema,
  closeShiftRequestSchema,
  idempotencyKeySchema,
  listShiftsQuerySchema,
  openShiftRequestSchema,
  posHandoverRequestSchema,
  posPickupsQuerySchema,
  posProductsQuerySchema,
  posQueueQuerySchema,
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
  expectedCashDue: '36000',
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
      posSaleRequestSchema.safeParse(
        sale({ paymentMethod: 'pos_card', expectedCashDue: undefined }),
      ).success,
    ).toBe(true);
  });

  it('needs the cash due exactly for a cash sale', () => {
    const parsed = posSaleRequestSchema.parse(
      sale({ expectedCashDue: '36050' }),
    );
    expect(parsed.expectedCashDue).toBe(36050n);
    expect(
      posSaleRequestSchema.safeParse(sale({ expectedCashDue: undefined }))
        .success,
    ).toBe(false);
    expect(
      posSaleRequestSchema.safeParse(sale({ paymentMethod: 'pos_card' }))
        .success,
    ).toBe(false);
    expect(
      posSaleRequestSchema.safeParse(sale({ expectedCashDue: '-1' })).success,
    ).toBe(false);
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

describe('posSaleRequestSchema bouquets', () => {
  const bouquet = (overrides: object = {}) => ({
    name: '  Wedding  ',
    qty: 2,
    components: [
      { variantId: V1, qty: 7 },
      { variantId: V2, qty: 3 },
    ],
    ...overrides,
  });
  const ok = (overrides: object) =>
    posSaleRequestSchema.safeParse(sale(overrides)).success;

  it('parses a bouquet only ticket, trims the name, defaults lines', () => {
    const parsed = posSaleRequestSchema.parse(
      sale({ lines: undefined, bouquets: [bouquet()] }),
    );
    expect(parsed.lines).toEqual([]);
    expect(parsed.bouquets[0]!.name).toBe('Wedding');
  });

  it('defaults bouquets and still needs one line or bouquet', () => {
    expect(posSaleRequestSchema.parse(sale()).bouquets).toEqual([]);
    expect(ok({ lines: [], bouquets: [] })).toBe(false);
    expect(ok({ lines: undefined, bouquets: undefined })).toBe(false);
  });

  it('refuses a bad name, qty and component list', () => {
    expect(ok({ bouquets: [bouquet({ name: '   ' })] })).toBe(false);
    expect(ok({ bouquets: [bouquet({ name: 'x'.repeat(101) })] })).toBe(false);
    expect(ok({ bouquets: [bouquet({ qty: 0 })] })).toBe(false);
    expect(ok({ bouquets: [bouquet({ qty: 101 })] })).toBe(false);
    expect(ok({ bouquets: [bouquet({ components: [] })] })).toBe(false);
    expect(
      ok({
        bouquets: [bouquet({ components: [{ variantId: V1, qty: 1001 }] })],
      }),
    ).toBe(false);
  });

  it('refuses a component twice but allows a variant in a line and a bouquet', () => {
    expect(
      ok({
        bouquets: [
          bouquet({
            components: [
              { variantId: V1, qty: 1 },
              { variantId: V1, qty: 2 },
            ],
          }),
        ],
      }),
    ).toBe(false);
    expect(ok({ bouquets: [bouquet()] })).toBe(true);
  });

  it('allows 50 components and refuses 51', () => {
    const components = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        variantId: `0190a5b0-0000-7000-8000-${String(i + 1).padStart(12, '0')}`,
        qty: 1,
      }));
    expect(ok({ bouquets: [bouquet({ components: components(50) })] })).toBe(
      true,
    );
    expect(ok({ bouquets: [bouquet({ components: components(51) })] })).toBe(
      false,
    );
  });

  it('limits bouquets to 20 and lines plus bouquets to 100', () => {
    const lines = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        variantId: `0190a5b0-0000-7000-8000-${String(i + 1).padStart(12, '0')}`,
        qty: 1,
      }));
    const bouquets = (n: number) => Array.from({ length: n }, () => bouquet());
    expect(ok({ lines: lines(80), bouquets: bouquets(20) })).toBe(true);
    expect(ok({ lines: lines(1), bouquets: bouquets(21) })).toBe(false);
    expect(ok({ lines: lines(81), bouquets: bouquets(20) })).toBe(false);
  });
});

describe('idempotencyKeySchema', () => {
  it('is a UUID', () => {
    expect(idempotencyKeySchema.safeParse(V1).success).toBe(true);
    expect(idempotencyKeySchema.safeParse('not-a-key').success).toBe(false);
    expect(idempotencyKeySchema.safeParse(undefined).success).toBe(false);
  });
});

describe('posProductsQuerySchema kitType', () => {
  it('takes a kit type and refuses another value', () => {
    expect(posProductsQuerySchema.parse({ kitType: 'none' }).kitType).toBe(
      'none',
    );
    expect(
      posProductsQuerySchema.safeParse({ kitType: 'bundle' }).success,
    ).toBe(false);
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

describe('openShiftRequestSchema', () => {
  it('takes a non-negative opening cash as a bigint', () => {
    expect(openShiftRequestSchema.parse({ openingCash: '0' })).toEqual({
      openingCash: 0n,
    });
    expect(openShiftRequestSchema.parse({ openingCash: '50000' })).toEqual({
      openingCash: 50000n,
    });
  });

  it.each(['-1', '1.5', 'abc', ''])(
    'refuses opening cash %j',
    (openingCash) => {
      expect(openShiftRequestSchema.safeParse({ openingCash }).success).toBe(
        false,
      );
    },
  );

  it('needs the opening cash', () => {
    expect(openShiftRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe('closeShiftRequestSchema', () => {
  it('takes the counted cash and an optional trimmed note', () => {
    expect(closeShiftRequestSchema.parse({ countedCash: '740' })).toEqual({
      countedCash: 740n,
    });
    expect(
      closeShiftRequestSchema.parse({ countedCash: '0', note: ' short ' }),
    ).toEqual({ countedCash: 0n, note: 'short' });
  });

  it('limits the note to 500 characters', () => {
    const note = (n: number) => 'x'.repeat(n);
    expect(
      closeShiftRequestSchema.safeParse({ countedCash: '1', note: note(500) })
        .success,
    ).toBe(true);
    expect(
      closeShiftRequestSchema.safeParse({ countedCash: '1', note: note(501) })
        .success,
    ).toBe(false);
  });

  it('refuses a negative count', () => {
    expect(
      closeShiftRequestSchema.safeParse({ countedCash: '-5' }).success,
    ).toBe(false);
  });
});

describe('cashOperationRequestSchema', () => {
  const op = (overrides: object = {}) => ({
    kind: 'cash_out',
    amount: '15000',
    reason: 'Collection',
    ...overrides,
  });

  it('parses a cash out', () => {
    expect(cashOperationRequestSchema.parse(op())).toEqual({
      kind: 'cash_out',
      amount: 15000n,
      reason: 'Collection',
    });
  });

  it('refuses a zero amount and the payment kind', () => {
    expect(
      cashOperationRequestSchema.safeParse(op({ amount: '0' })).success,
    ).toBe(false);
    expect(
      cashOperationRequestSchema.safeParse(op({ kind: 'payment' })).success,
    ).toBe(false);
  });

  it('needs a reason of 1-200 characters', () => {
    expect(
      cashOperationRequestSchema.safeParse(op({ reason: '  ' })).success,
    ).toBe(false);
    expect(
      cashOperationRequestSchema.safeParse(op({ reason: 'x'.repeat(200) }))
        .success,
    ).toBe(true);
    expect(
      cashOperationRequestSchema.safeParse(op({ reason: 'x'.repeat(201) }))
        .success,
    ).toBe(false);
    expect(
      cashOperationRequestSchema.safeParse(op({ reason: undefined })).success,
    ).toBe(false);
  });
});

describe('listShiftsQuerySchema', () => {
  it('defaults the page size and takes the filters', () => {
    expect(listShiftsQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(
      listShiftsQuerySchema.parse({ locationId: LOCATION, state: 'open' }),
    ).toEqual({ locationId: LOCATION, state: 'open', limit: 50 });
  });

  it('refuses an unknown state', () => {
    expect(listShiftsQuerySchema.safeParse({ state: 'x' }).success).toBe(false);
  });
});

describe('posHandoverRequestSchema', () => {
  it('accepts a body without payment (an order paid online)', () => {
    expect(posHandoverRequestSchema.parse({})).toEqual({});
  });

  it('parses the payment amount into a bigint', () => {
    expect(
      posHandoverRequestSchema.parse({
        payment: { method: 'pos_card', amount: '4500' },
      }),
    ).toEqual({ payment: { method: 'pos_card', amount: 4500n } });
  });

  it('needs the cash due exactly for a cash payment', () => {
    expect(
      posHandoverRequestSchema.parse({
        payment: { method: 'pos_cash', amount: '4520', cashDue: '4500' },
      }),
    ).toEqual({
      payment: { method: 'pos_cash', amount: 4520n, cashDue: 4500n },
    });
    for (const payment of [
      { method: 'pos_cash', amount: '4500' },
      { method: 'pos_card', amount: '4500', cashDue: '4500' },
    ]) {
      expect(posHandoverRequestSchema.safeParse({ payment }).success).toBe(
        false,
      );
    }
  });

  it.each([
    ['an unknown method', { method: 'online_card', amount: '100' }],
    ['a zero amount', { method: 'pos_cash', amount: '0' }],
    ['a negative amount', { method: 'pos_cash', amount: '-5' }],
    ['a non-numeric amount', { method: 'pos_cash', amount: '12.5' }],
    ['a number amount', { method: 'pos_cash', amount: 100 }],
    ['a missing amount', { method: 'pos_cash', cashDue: '100' }],
  ])('rejects %s', (_name, payment) => {
    expect(posHandoverRequestSchema.safeParse({ payment }).success).toBe(false);
  });
});

describe('posPickupsQuerySchema', () => {
  it('defaults the page size and trims q', () => {
    expect(posPickupsQuerySchema.parse({ q: '  067 ' })).toEqual({
      q: '067',
      limit: 50,
    });
  });

  it('rejects an empty or too long q', () => {
    expect(posPickupsQuerySchema.safeParse({ q: '   ' }).success).toBe(false);
    expect(
      posPickupsQuerySchema.safeParse({ q: 'x'.repeat(101) }).success,
    ).toBe(false);
    expect(
      posPickupsQuerySchema.safeParse({ q: 'x'.repeat(100) }).success,
    ).toBe(true);
  });
});

describe('posQueueQuerySchema', () => {
  it('defaults to every queue state and the default page size', () => {
    expect(posQueueQuerySchema.parse({})).toEqual({ limit: 50 });
  });

  it('accepts the three queue states only', () => {
    for (const state of ['confirmed', 'assembling', 'in_delivery']) {
      expect(posQueueQuerySchema.parse({ state }).state).toBe(state);
    }
    for (const state of ['placed', 'ready_for_pickup', 'completed', '']) {
      expect(posQueueQuerySchema.safeParse({ state }).success).toBe(false);
    }
  });
});
