// When a holiday is (CNT-05). Pure: a day is `YYYY-MM-DD` with no time and no
// zone; the caller knows what day it is in the time zone of the network.

/** The rule a holiday repeats by, every year. */
export type HolidayRule =
  /** The same day of a month. */
  | { type: 'fixed'; month: number; day: number }
  /** The first to fourth (1–4) or the last (-1) weekday of a month; Monday is 1. */
  | { type: 'weekday'; month: number; weekday: number; nth: number }
  /** So many days after Easter, or before it when negative. */
  | { type: 'easter'; calendar: EasterCalendar; offset: number };

export const EASTER_CALENDARS = ['orthodox', 'western'] as const;
export type EasterCalendar = (typeof EASTER_CALENDARS)[number];

/** Most days a holiday can be away from Easter: it then stays in the year of its Easter. */
export const MAX_EASTER_OFFSET = 70;

const DAY_MS = 86_400_000;
const utc = (year: number, month: number, day: number) =>
  Date.UTC(year, month - 1, day);

/** The day of the holiday in a year. */
export function holidayDate(rule: HolidayRule, year: number): string {
  return new Date(dayOf(rule, year)).toISOString().slice(0, 10);
}

/** The nearest day of the holiday that is not before `today`. */
export function nextHolidayDate(rule: HolidayRule, today: string): string {
  const year = Number(today.slice(0, 4));
  const date = holidayDate(rule, year);
  return date >= today ? date : holidayDate(rule, year + 1);
}

function dayOf(rule: HolidayRule, year: number): number {
  switch (rule.type) {
    case 'fixed':
      return utc(year, rule.month, rule.day);
    case 'weekday': {
      const { month, weekday, nth } = rule;
      if (nth === -1) {
        const last = utc(year, month + 1, 0);
        return last - ((isoWeekday(last) - weekday + 7) % 7) * DAY_MS;
      }
      const first = utc(year, month, 1);
      const shift = (weekday - isoWeekday(first) + 7) % 7;
      return first + (shift + (nth - 1) * 7) * DAY_MS;
    }
    case 'easter':
      return (
        (rule.calendar === 'orthodox'
          ? orthodoxEaster(year)
          : westernEaster(year)) +
        rule.offset * DAY_MS
      );
  }
}

const isoWeekday = (time: number) => new Date(time).getUTCDay() || 7;

/** The Gregorian computus (Meeus, Jones, Butcher). */
function westernEaster(year: number): number {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const sum = h + l - 7 * m + 114;
  return utc(year, Math.floor(sum / 31), (sum % 31) + 1);
}

/** The Julian computus (Meeus), moved to the Gregorian calendar. */
function orthodoxEaster(year: number): number {
  const d = (19 * (year % 19) + 15) % 30;
  const e = (2 * (year % 4) + 4 * (year % 7) - d + 34) % 7;
  const sum = d + e + 114;
  const century = Math.floor(year / 100);
  const behind = century - Math.floor(century / 4) - 2;
  return utc(year, Math.floor(sum / 31), (sum % 31) + 1) + behind * DAY_MS;
}
