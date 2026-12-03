export { localTime, zoneOffsetMs } from '../../common/time-zone.js';

const DAY_MS = 86_400_000;

/** UTC midnight of the calendar day of `date`. */
export function utcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

export function addDays(day: Date, days: number): Date {
  return new Date(day.getTime() + days * DAY_MS);
}

/** ISO weekday of a date: 1 = Monday … 7 = Sunday. */
export function isoWeekday(day: Date): number {
  return ((day.getUTCDay() + 6) % 7) + 1;
}

/** The i-th of n moments spread evenly from `start` over `windowMs`. */
export function spread(
  start: Date,
  windowMs: number,
  index: number,
  count: number,
): Date {
  return new Date(
    start.getTime() + Math.floor((windowMs * index) / Math.max(1, count)),
  );
}
