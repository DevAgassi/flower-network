import { nextDaytime } from './quiet-hours.js';

const next = (iso: string, zone = 'Europe/Kyiv') =>
  nextDaytime(new Date(iso), zone).toISOString();

describe('nextDaytime', () => {
  // Kyiv is UTC+2 in December.
  it.each([
    ['08:00', '2026-12-05T06:00:00.000Z'],
    ['12:30', '2026-12-05T10:30:00.000Z'],
    ['20:59:59', '2026-12-05T18:59:59.000Z'],
  ])('sends at once at %s', (_label, now) => {
    expect(next(now)).toBe(now);
  });

  it.each([
    ['21:00, for the next morning', '2026-12-05T19:00:00.000Z', 6],
    ['23:59, for the next morning', '2026-12-05T21:59:00.000Z', 6],
    ['00:00, for the same morning', '2026-12-05T22:00:00.000Z', 6],
    ['07:59, for the same morning', '2026-12-06T05:59:00.000Z', 6],
    ['the end of a year', '2026-12-31T20:00:00.000Z', 1],
  ])('holds the message at %s', (_label, now, day) => {
    const month = day === 1 ? '2027-01' : '2026-12';
    expect(next(now)).toBe(`${month}-0${day}T06:00:00.000Z`);
  });

  it('follows the clock change of the night', () => {
    // Kyiv moves from UTC+2 to UTC+3 on 2027-03-28 at 03:00.
    expect(next('2027-03-27T20:00:00.000Z')).toBe('2027-03-28T05:00:00.000Z');
  });

  it('uses the time zone of the network', () => {
    expect(next('2026-12-05T19:00:00.000Z', 'America/New_York')).toBe(
      '2026-12-05T19:00:00.000Z',
    );
  });
});
