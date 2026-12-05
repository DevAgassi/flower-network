import { describe, expect, it } from 'vitest';
import {
  differenceKind,
  openedOnEarlierDay,
  optionalText,
  parseCashAmount,
  shiftConflictError,
  signedAmount,
  trimmedText,
} from './shift';

describe('shiftConflictError', () => {
  it('maps the codes of the shift calls', () => {
    expect(shiftConflictError('shift_not_open')).toBe('shiftNotOpen');
    expect(shiftConflictError('shift_already_open')).toBe('shiftAlreadyOpen');
    expect(shiftConflictError('shift_closed')).toBe('shiftClosed');
    expect(shiftConflictError('insufficient_cash')).toBe('insufficientCash');
    expect(shiftConflictError('idempotency_key_reused')).toBe(
      'idempotencyKeyReused',
    );
  });

  it('knows nothing about other codes', () => {
    expect(shiftConflictError('insufficient_stock')).toBeUndefined();
    expect(shiftConflictError('toString')).toBeUndefined();
    expect(shiftConflictError(undefined)).toBeUndefined();
  });
});

describe('parseCashAmount', () => {
  it('parses an amount to minor units', () => {
    expect(parseCashAmount('125.50', 'UAH', false)).toEqual({
      ok: true,
      amount: 12550n,
    });
  });

  it('accepts zero only when allowed', () => {
    expect(parseCashAmount('0', 'UAH', true)).toEqual({ ok: true, amount: 0n });
    expect(parseCashAmount('0', 'UAH', false)).toEqual({
      ok: false,
      problem: 'zero',
    });
  });

  it('rejects text and negative amounts', () => {
    expect(parseCashAmount('abc', 'UAH', true)).toEqual({
      ok: false,
      problem: 'invalid',
    });
    expect(parseCashAmount('-5', 'UAH', true).ok).toBe(false);
    expect(parseCashAmount('', 'UAH', true).ok).toBe(false);
  });
});

describe('trimmedText and optionalText', () => {
  it('requires 1..max characters after trimming', () => {
    expect(trimmedText('  Collection ', 200)).toBe('Collection');
    expect(trimmedText('   ', 200)).toBeNull();
    expect(trimmedText('x'.repeat(201), 200)).toBeNull();
    expect(trimmedText('x'.repeat(200), 200)).toHaveLength(200);
  });

  it('treats empty as absent and too long as invalid', () => {
    expect(optionalText('  ', 500)).toBeUndefined();
    expect(optionalText(' short ', 500)).toBe('short');
    expect(optionalText('x'.repeat(501), 500)).toBe(false);
  });
});

describe('openedOnEarlierDay', () => {
  const now = new Date('2026-05-10T10:00:00Z');

  it('is false on the same day', () => {
    expect(openedOnEarlierDay('2026-05-10T06:00:00Z', now, 'UTC')).toBe(false);
  });

  it('is true on an earlier day', () => {
    expect(openedOnEarlierDay('2026-05-09T20:00:00Z', now, 'UTC')).toBe(true);
  });

  it('uses the time zone for the day boundary', () => {
    // 22:30 UTC on the 9th is already the 10th in Kyiv (UTC+3 in May).
    const opened = '2026-05-09T22:30:00Z';
    expect(openedOnEarlierDay(opened, now, 'Europe/Kyiv')).toBe(false);
    expect(openedOnEarlierDay(opened, now, 'UTC')).toBe(true);
  });
});

describe('differenceKind and signedAmount', () => {
  const format = (amount: bigint) => `${amount}`;

  it('classifies the difference', () => {
    expect(differenceKind('-1000')).toBe('short');
    expect(differenceKind('500')).toBe('surplus');
    expect(differenceKind('0')).toBe('even');
    expect(differenceKind(null)).toBeNull();
  });

  it('signs a surplus and keeps the minus of a shortage', () => {
    expect(signedAmount('500', format)).toBe('+500');
    expect(signedAmount('-1000', format)).toBe('-1000');
    expect(signedAmount('0', format)).toBe('0');
  });
});
