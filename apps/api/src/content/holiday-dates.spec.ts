import { describe, expect, it } from 'vitest';
import {
  holidayDate,
  type HolidayRule,
  MAX_EASTER_OFFSET,
  nextHolidayDate,
} from './holiday-dates.js';

const easter = (calendar: 'orthodox' | 'western', offset = 0): HolidayRule => ({
  type: 'easter',
  calendar,
  offset,
});

describe('dates of holidays', () => {
  it.each([
    [2023, '2023-04-16', '2023-04-09'],
    [2024, '2024-05-05', '2024-03-31'],
    [2025, '2025-04-20', '2025-04-20'],
    [2026, '2026-04-12', '2026-04-05'],
    [2027, '2027-05-02', '2027-03-28'],
    [2030, '2030-04-28', '2030-04-21'],
    [2038, '2038-04-25', '2038-04-25'],
  ])('knows Easter of %i', (year, orthodox, western) => {
    expect(holidayDate(easter('orthodox'), year)).toBe(orthodox);
    expect(holidayDate(easter('western'), year)).toBe(western);
  });

  it('counts days from Easter, across the end of a month', () => {
    expect(holidayDate(easter('orthodox', -7), 2026)).toBe('2026-04-05');
    expect(holidayDate(easter('orthodox', 49), 2026)).toBe('2026-05-31');
    expect(holidayDate(easter('western', -7), 2024)).toBe('2024-03-24');
  });

  it('keeps every allowed distance from Easter inside the year', () => {
    for (let year = 1990; year < 2200; year++) {
      for (const calendar of ['orthodox', 'western'] as const) {
        for (const offset of [-MAX_EASTER_OFFSET, MAX_EASTER_OFFSET]) {
          const date = holidayDate(easter(calendar, offset), year);
          expect(date.slice(0, 4)).toBe(String(year));
        }
      }
    }
  });

  it('finds a weekday of a month by its number, and the last one', () => {
    const rule = (month: number, weekday: number, nth: number) =>
      ({ type: 'weekday', month, weekday, nth }) as const;
    // Second Sunday of May, third Sunday of June, first Sunday of October.
    expect(holidayDate(rule(5, 7, 2), 2026)).toBe('2026-05-10');
    expect(holidayDate(rule(6, 7, 3), 2026)).toBe('2026-06-21');
    expect(holidayDate(rule(10, 7, 1), 2023)).toBe('2023-10-01');
    // The month starts with the weekday, and the month ends with it.
    expect(holidayDate(rule(6, 1, 1), 2026)).toBe('2026-06-01');
    expect(holidayDate(rule(5, 7, -1), 2026)).toBe('2026-05-31');
    expect(holidayDate(rule(12, 1, -1), 2026)).toBe('2026-12-28');
  });

  it('gives today itself, then the next year', () => {
    const rule = { type: 'fixed', month: 3, day: 8 } as const;
    expect(nextHolidayDate(rule, '2026-03-07')).toBe('2026-03-08');
    expect(nextHolidayDate(rule, '2026-03-08')).toBe('2026-03-08');
    expect(nextHolidayDate(rule, '2026-03-09')).toBe('2027-03-08');
    expect(nextHolidayDate(easter('orthodox'), '2026-04-13')).toBe(
      '2027-05-02',
    );
  });
});
