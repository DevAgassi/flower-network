import type { ApiSchemas } from '@flower/api-client';

// How the date of a holiday is found (CNT-05), as the dialog edits it.

export type HolidayRule = ApiSchemas['HolidayRule'];
export type RuleType = HolidayRule['type'];

export const RULE_TYPES = [
  'fixed',
  'weekday',
  'easter',
] as const satisfies readonly RuleType[];
export const NTHS = ['1', '2', '3', '4', 'last'] as const;
export type Nth = (typeof NTHS)[number];
export const EASTER_CALENDARS = ['orthodox', 'western'] as const;
export const MAX_EASTER_OFFSET = 70;

/** Every field of every type, so a change of the type loses nothing typed. */
export interface RuleFields {
  type: RuleType;
  /** 1 to 12 */
  month: number;
  day: string;
  /** Monday is 1 */
  weekday: number;
  nth: Nth;
  calendar: (typeof EASTER_CALENDARS)[number];
  offset: string;
}

const START: RuleFields = {
  type: 'fixed',
  month: 1,
  day: '1',
  weekday: 7,
  nth: '1',
  calendar: 'orthodox',
  offset: '0',
};

export function fieldsOf(rule?: HolidayRule): RuleFields {
  switch (rule?.type) {
    case undefined:
      return START;
    case 'fixed':
      return { ...START, ...rule, day: String(rule.day) };
    case 'weekday':
      return { ...START, ...rule, nth: nthOf(rule.nth) };
    case 'easter':
      return { ...START, ...rule, offset: String(rule.offset) };
  }
}

/** Null while a number is missing or is not one the API takes. */
export function ruleOf(fields: RuleFields): HolidayRule | null {
  const { type, month, weekday, nth, calendar } = fields;
  switch (type) {
    case 'fixed': {
      const day = whole(fields.day);
      return day !== null && day >= 1 && day <= daysIn(month)
        ? { type, month, day }
        : null;
    }
    case 'weekday':
      return {
        type,
        month,
        weekday,
        nth: nth === 'last' ? -1 : (Number(nth) as 1 | 2 | 3 | 4),
      };
    case 'easter': {
      const offset = whole(fields.offset);
      return offset !== null && Math.abs(offset) <= MAX_EASTER_OFFSET
        ? { type, calendar, offset }
        : null;
    }
  }
}

export const nthOf = (nth: number): Nth =>
  nth === -1 ? 'last' : (String(nth) as Nth);

/** Days a month has in every year: 28 in February. */
export const daysIn = (month: number): number =>
  new Date(Date.UTC(2027, month, 0)).getUTCDate();

function whole(text: string): number | null {
  return /^-?\d{1,3}$/.test(text.trim()) ? Number(text) : null;
}

// 2027 is a common year and its March begins on a Monday.
const utc = (month: number, day: number) =>
  new Date(Date.UTC(2027, month - 1, day));

/** Names of months, weekdays and days in the language of the screen. */
export function calendarNames(locale: string) {
  const of = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
  const month = of({ month: 'long' });
  const weekday = of({ weekday: 'long' });
  const day = of({ day: 'numeric', month: 'long' });
  const date = of({ dateStyle: 'full' });
  return {
    month: (number: number) => month.format(utc(number, 1)),
    weekday: (number: number) => weekday.format(utc(3, number)),
    day: (inMonth: number, number: number) => day.format(utc(inMonth, number)),
    /** `2027-03-08` in full. */
    date: (iso: string) => date.format(new Date(iso)),
  };
}
