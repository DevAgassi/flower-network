import type { ApiSchemas } from '@flower/api-client';

export type OpeningHours = ApiSchemas['OpeningHours'];

export type DayMode = 'closed' | 'open' | 'allDay';

/** One row of the weekly editor. `opens` and `closes` matter only in `open` mode. */
export interface DayForm {
  /** ISO weekday: 1 = Monday ... 7 = Sunday. */
  weekday: number;
  mode: DayMode;
  opens: string;
  closes: string;
}

export const ALL_DAY_OPENS = '00:00';
export const ALL_DAY_CLOSES = '24:00';
export const DEFAULT_OPENS = '09:00';
export const DEFAULT_CLOSES = '20:00';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * `<input type="time">` cannot show `24:00`, so the form writes a midnight
 * close as `00:00` (a close at the start of the day is never valid otherwise)
 * and the API value is `24:00`.
 */
const MIDNIGHT = '00:00';
const apiCloses = (closes: string) =>
  closes === MIDNIGHT ? ALL_DAY_CLOSES : closes;

/** Seven rows, Monday first. A weekday without a row in `hours` is closed; 00:00-24:00 is "24 h". */
export function hoursToForm(hours: readonly OpeningHours[]): DayForm[] {
  return Array.from({ length: 7 }, (_, index) => {
    const weekday = index + 1;
    const row = hours.find((hour) => hour.weekday === weekday);
    if (!row) {
      return {
        weekday,
        mode: 'closed',
        opens: DEFAULT_OPENS,
        closes: DEFAULT_CLOSES,
      };
    }
    if (row.opens === ALL_DAY_OPENS && row.closes === ALL_DAY_CLOSES) {
      return {
        weekday,
        mode: 'allDay',
        opens: DEFAULT_OPENS,
        closes: DEFAULT_CLOSES,
      };
    }
    const closes = row.closes === ALL_DAY_CLOSES ? MIDNIGHT : row.closes;
    return { weekday, mode: 'open', opens: row.opens, closes };
  });
}

/** API `hours[]`: closed days have no row. */
export function formToHours(days: readonly DayForm[]): OpeningHours[] {
  return days.flatMap((day): OpeningHours[] => {
    if (day.mode === 'closed') return [];
    if (day.mode === 'allDay') {
      return [
        { weekday: day.weekday, opens: ALL_DAY_OPENS, closes: ALL_DAY_CLOSES },
      ];
    }
    return [
      { weekday: day.weekday, opens: day.opens, closes: apiCloses(day.closes) },
    ];
  });
}

export type HoursProblem = 'format' | 'order';

/** Weekdays that cannot be sent, with the reason: a malformed time, or opens not earlier than closes. */
export function validateHours(
  days: readonly DayForm[],
): { weekday: number; problem: HoursProblem }[] {
  const problems: { weekday: number; problem: HoursProblem }[] = [];
  for (const day of days) {
    if (day.mode !== 'open') continue;
    if (!TIME.test(day.opens) || !TIME.test(day.closes)) {
      problems.push({ weekday: day.weekday, problem: 'format' });
    } else if (day.opens >= apiCloses(day.closes)) {
      problems.push({ weekday: day.weekday, problem: 'order' });
    }
  }
  return problems;
}
