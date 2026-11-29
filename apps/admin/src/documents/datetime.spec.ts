import { describe, expect, it } from 'vitest';
import {
  fromDateTimeLocal,
  isInFuture,
  receivedAtForSave,
  toDateTimeLocal,
} from './datetime';

describe('datetime-local helpers', () => {
  it('maps an empty value to null', () => {
    expect(fromDateTimeLocal('')).toBeNull();
    expect(fromDateTimeLocal('not a date')).toBeNull();
  });

  it('round-trips a local value through ISO UTC', () => {
    for (const value of [
      '2026-03-01T09:30',
      '2026-07-15T23:59',
      '2026-01-01T00:00',
    ]) {
      const iso = fromDateTimeLocal(value);
      expect(iso).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
      expect(toDateTimeLocal(iso!)).toBe(value);
    }
  });

  it('reads a local value in the browser time zone', () => {
    const local = new Date(2026, 5, 10, 14, 5);
    expect(fromDateTimeLocal('2026-06-10T14:05')).toBe(local.toISOString());
    expect(toDateTimeLocal(local.toISOString())).toBe('2026-06-10T14:05');
  });

  it('shows an unparsable ISO value as empty', () => {
    expect(toDateTimeLocal('nope')).toBe('');
  });
});

describe('isInFuture', () => {
  const now = new Date(2026, 5, 10, 12, 0);

  it('is true only after now', () => {
    expect(isInFuture(new Date(2026, 5, 10, 12, 1).toISOString(), now)).toBe(
      true,
    );
    expect(isInFuture(new Date(2026, 5, 10, 11, 59).toISOString(), now)).toBe(
      false,
    );
    expect(isInFuture(now.toISOString(), now)).toBe(false);
  });
});

describe('receivedAtForSave', () => {
  const original = new Date(2026, 5, 10, 14, 5, 42, 123).toISOString();

  it('keeps the original (with seconds) while the field is untouched', () => {
    expect(receivedAtForSave(toDateTimeLocal(original), original)).toBe(
      original,
    );
  });

  it('uses the typed value once it changed', () => {
    expect(receivedAtForSave('2026-06-11T09:00', original)).toBe(
      new Date(2026, 5, 11, 9, 0).toISOString(),
    );
  });

  it('is null for an emptied field or without an original', () => {
    expect(receivedAtForSave('', original)).toBeNull();
    expect(receivedAtForSave('', null)).toBeNull();
  });
});
