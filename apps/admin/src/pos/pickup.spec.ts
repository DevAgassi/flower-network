import { describe, expect, it } from 'vitest';
import {
  classifyHandover,
  handoverPayload,
  isOverdue,
  outstandingOf,
  pickupQuery,
} from './pickup';
import { posSearchSchema } from './search';

describe('pickupQuery', () => {
  it('trims, caps at 100 and drops an empty text', () => {
    expect(pickupQuery('  R123  ')).toBe('R123');
    expect(pickupQuery('   ')).toBeUndefined();
    expect(pickupQuery('x'.repeat(150))).toHaveLength(100);
  });
});

describe('isOverdue', () => {
  const now = new Date('2026-05-01T12:00:00Z');
  it('is true only after the deadline', () => {
    expect(isOverdue('2026-05-01T11:59:59Z', now)).toBe(true);
    expect(isOverdue('2026-05-01T12:00:01Z', now)).toBe(false);
  });
  it('is false without a deadline or with garbage', () => {
    expect(isOverdue(null, now)).toBe(false);
    expect(isOverdue('nope', now)).toBe(false);
  });
});

describe('outstandingOf', () => {
  it('is total minus paid, never negative', () => {
    expect(outstandingOf({ total: '12500', paymentTotal: '0' })).toBe(12500n);
    expect(outstandingOf({ total: '12500', paymentTotal: '12500' })).toBe(0n);
    expect(outstandingOf({ total: '100', paymentTotal: '300' })).toBe(0n);
  });
});

describe('handoverPayload', () => {
  it('carries the whole outstanding amount for an unpaid order', () => {
    expect(handoverPayload(12500n, 'pos_card', 12500n)).toEqual({
      payment: { method: 'pos_card', amount: '12500' },
    });
  });
  it('carries the cash due for cash only', () => {
    expect(handoverPayload(12345n, 'pos_cash', 12350n)).toEqual({
      payment: { method: 'pos_cash', amount: '12345', cashDue: '12350' },
    });
    expect(handoverPayload(12345n, 'pos_card', 12350n)).toEqual({
      payment: { method: 'pos_card', amount: '12345' },
    });
  });
  it('carries no payment for a paid order', () => {
    expect(handoverPayload(0n, 'pos_cash', 0n)).toEqual({});
  });
});

describe('classifyHandover', () => {
  it('maps every answer', () => {
    expect(
      classifyHandover({
        ok: false,
        error: 'totalChanged',
        total: '9',
        cashDue: '10',
      }),
    ).toEqual({ kind: 'totalChanged', total: '9', cashDue: '10' });
    expect(classifyHandover({ ok: false, error: 'notReady' })).toEqual({
      kind: 'stale',
      reason: 'notReady',
    });
    expect(classifyHandover({ ok: false, error: 'alreadyPaid' })).toEqual({
      kind: 'stale',
      reason: 'alreadyPaid',
    });
    expect(classifyHandover({ ok: false, error: 'paymentRequired' })).toEqual({
      kind: 'stale',
      reason: 'paymentRequired',
    });
    expect(classifyHandover({ ok: false, error: 'shiftNotOpen' })).toEqual({
      kind: 'shiftNotOpen',
    });
    expect(
      classifyHandover({
        ok: false,
        error: 'insufficientStock',
        shortages: [],
      }),
    ).toMatchObject({ kind: 'failure' });
  });
});

describe('posSearchSchema tab', () => {
  it('keeps a known tab and drops anything else', () => {
    expect(posSearchSchema.parse({ tab: 'pickups' }).tab).toBe('pickups');
    expect(posSearchSchema.parse({ tab: 'sale' }).tab).toBe('sale');
    expect(posSearchSchema.parse({ tab: 'x' }).tab).toBeUndefined();
    expect(posSearchSchema.parse({ tab: 5 }).tab).toBeUndefined();
    expect(posSearchSchema.parse({}).tab).toBeUndefined();
  });
});
