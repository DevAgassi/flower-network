import { describe, expect, it } from 'vitest';
import { localDate, localTime, zoneOffsetMs } from './time-zone.js';

const KYIV = 'Europe/Kyiv';
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe('time zone helpers', () => {
  it('knows the Kyiv offset before and after the switches', () => {
    expect(zoneOffsetMs(KYIV, new Date('2026-03-28T12:00:00Z'))).toBe(
      2 * 3_600_000,
    );
    expect(zoneOffsetMs(KYIV, new Date('2026-03-29T12:00:00Z'))).toBe(
      3 * 3_600_000,
    );
    expect(zoneOffsetMs(KYIV, new Date('2026-10-25T12:00:00Z'))).toBe(
      2 * 3_600_000,
    );
  });

  it('maps wall clock to the right instant on DST switch days', () => {
    // Spring forward 2026-03-29: 10:00 is already UTC+3.
    expect(localTime(KYIV, day('2026-03-29'), 10).toISOString()).toBe(
      '2026-03-29T07:00:00.000Z',
    );
    // Fall back 2026-10-25: 10:00 is UTC+2.
    expect(localTime(KYIV, day('2026-10-25'), 10).toISOString()).toBe(
      '2026-10-25T08:00:00.000Z',
    );
  });

  it('returns the local date and ISO weekday', () => {
    // 2026-03-29 is a Sunday.
    expect(localDate(KYIV, new Date('2026-03-29T10:00:00Z'))).toEqual({
      year: 2026,
      month: 3,
      day: 29,
      weekday: 7,
    });
    // 22:30 UTC is already the next day in Kyiv (Monday 2026-03-30).
    expect(localDate(KYIV, new Date('2026-03-29T22:30:00Z'))).toEqual({
      year: 2026,
      month: 3,
      day: 30,
      weekday: 1,
    });
    // 2026-10-25 is a Sunday; 21:30 UTC (UTC+2) is Monday.
    expect(localDate(KYIV, new Date('2026-10-24T21:30:00Z'))).toMatchObject({
      day: 25,
      weekday: 7,
    });
    expect(localDate(KYIV, new Date('2026-10-25T22:30:00Z'))).toMatchObject({
      day: 26,
      weekday: 1,
    });
  });
});
