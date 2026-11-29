import {
  isoWeekday,
  localTime,
  zoneOffsetMs,
  spread,
  utcDay,
} from './clock.js';

const HOUR = 3_600_000;
const ZONE = 'Europe/Kyiv';

describe('localTime (Europe/Kyiv)', () => {
  it('uses UTC+2 in winter and UTC+3 in summer', () => {
    expect(
      localTime(ZONE, new Date('2026-01-15T00:00:00Z'), 9).toISOString(),
    ).toBe('2026-01-15T07:00:00.000Z');
    expect(
      localTime(ZONE, new Date('2026-07-15T00:00:00Z'), 9).toISOString(),
    ).toBe('2026-07-15T06:00:00.000Z');
  });

  it('is right on the days of the DST switch', () => {
    // 2026-03-29: clocks go from 03:00 to 04:00; 09:00 is already UTC+3.
    expect(
      localTime(ZONE, new Date('2026-03-29T00:00:00Z'), 9).toISOString(),
    ).toBe('2026-03-29T06:00:00.000Z');
    // 2026-03-28 is still winter time.
    expect(
      localTime(ZONE, new Date('2026-03-28T00:00:00Z'), 21).toISOString(),
    ).toBe('2026-03-28T19:00:00.000Z');
    // 2026-10-25: clocks go back from 04:00 to 03:00; 09:00 is UTC+2.
    expect(
      localTime(ZONE, new Date('2026-10-25T00:00:00Z'), 9).toISOString(),
    ).toBe('2026-10-25T07:00:00.000Z');
  });

  it('reports the offset', () => {
    expect(zoneOffsetMs(ZONE, new Date('2026-01-01T12:00:00Z'))).toBe(2 * HOUR);
    expect(zoneOffsetMs(ZONE, new Date('2026-07-01T12:00:00Z'))).toBe(3 * HOUR);
  });
});

describe('another zone', () => {
  it('follows the given time zone', () => {
    expect(
      localTime(
        'Europe/London',
        new Date('2026-07-15T00:00:00Z'),
        9,
      ).toISOString(),
    ).toBe('2026-07-15T08:00:00.000Z');
    expect(zoneOffsetMs('UTC', new Date('2026-07-15T00:00:00Z'))).toBe(0);
  });
});

describe('date helpers', () => {
  it('gives ISO weekdays', () => {
    expect(isoWeekday(new Date('2026-03-02T00:00:00Z'))).toBe(1);
    expect(isoWeekday(new Date('2026-03-08T00:00:00Z'))).toBe(7);
  });

  it('cuts a date to UTC midnight and spreads moments', () => {
    expect(utcDay(new Date('2026-03-02T15:30:00Z')).toISOString()).toBe(
      '2026-03-02T00:00:00.000Z',
    );
    const start = new Date('2026-03-02T07:00:00Z');
    expect(spread(start, 90 * 60_000, 1, 3).getTime() - start.getTime()).toBe(
      30 * 60_000,
    );
  });
});
