import { describe, expect, it } from 'vitest';
import { clockIn, hoursSpans, nextOpening } from './store-hours';

const day = (weekday: number, opensAt = '08:00', closesAt = '21:00') => ({
  weekday,
  opensAt,
  closesAt,
});

describe('clockIn', () => {
  it('gives the day and time of the zone, not of UTC', () => {
    // Sunday 22:30 UTC is Monday in Kyiv.
    const instant = new Date('2026-12-20T22:30:00Z');
    expect(clockIn(instant, 'Europe/Kyiv')).toEqual({
      weekday: 1,
      time: '00:30',
    });
    expect(clockIn(instant, 'America/New_York')).toEqual({
      weekday: 7,
      time: '17:30',
    });
  });
});

describe('nextOpening', () => {
  // Monday to Friday 08:00–21:00, Saturday in two shifts, Sunday closed.
  const week = [
    ...[1, 2, 3, 4, 5].map((d) => day(d)),
    day(6, '15:00', '18:00'),
    day(6, '09:00', '13:00'),
  ];

  it.each([
    ['open now', 1, '08:00', { kind: 'openUntil', time: '21:00' }],
    ['before opening', 1, '07:59', { kind: 'today', time: '08:00' }],
    ['closing time is closed', 1, '21:00', { kind: 'tomorrow', time: '08:00' }],
    ['between two shifts', 6, '14:00', { kind: 'today', time: '15:00' }],
    ['first shift is open', 6, '10:00', { kind: 'openUntil', time: '13:00' }],
    [
      'over the closed day',
      6,
      '18:30',
      { kind: 'weekday', weekday: 1, time: '08:00' },
    ],
    ['on the closed day', 7, '12:00', { kind: 'tomorrow', time: '08:00' }],
  ])('%s', (_name, weekday, time, expected) => {
    expect(nextOpening(week, { weekday, time })).toEqual(expected);
  });

  it('finds the same day of the next week', () => {
    expect(nextOpening([day(3)], { weekday: 3, time: '22:00' })).toEqual({
      kind: 'weekday',
      weekday: 3,
      time: '08:00',
    });
  });

  it('is null without hours', () => {
    expect(nextOpening([], { weekday: 1, time: '12:00' })).toBeNull();
  });
});

describe('hoursSpans', () => {
  it('joins equal neighbours, whatever their order', () => {
    expect(
      hoursSpans([day(7, '09:00', '20:00'), day(2), day(1), day(3)]),
    ).toEqual([
      { from: 1, to: 3, opensAt: '08:00', closesAt: '21:00' },
      { from: 7, to: 7, opensAt: '09:00', closesAt: '20:00' },
    ]);
  });

  it('breaks at a closed day and at other hours', () => {
    expect(
      hoursSpans([day(1), day(3), day(4, '08:00', '20:00')]).map((s) => [
        s.from,
        s.to,
      ]),
    ).toEqual([
      [1, 1],
      [3, 3],
      [4, 4],
    ]);
  });

  it('keeps two shifts of one day apart', () => {
    expect(
      hoursSpans([day(1, '08:00', '12:00'), day(1, '13:00', '18:00')]),
    ).toHaveLength(2);
  });

  it('is empty without hours', () => {
    expect(hoursSpans([])).toEqual([]);
  });
});
