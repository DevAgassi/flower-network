const TIME_ZONE = 'Europe/Kyiv';

const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Offset of Europe/Kyiv from UTC at `instant`, in milliseconds (DST aware). */
export function kyivOffsetMs(instant: Date): number {
  const parts = Object.fromEntries(
    formatter.formatToParts(instant).map((p) => [p.type, Number(p.value)]),
  );
  const wall = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return wall - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * The instant at which the Kyiv wall clock shows `hour:minute` on the
 * calendar day of `day` (a UTC midnight standing for a date). Two passes
 * settle the offset around the DST switches.
 */
export function kyivTime(day: Date, hour: number, minute = 0): Date {
  const wall = day.getTime() + (hour * 60 + minute) * 60_000;
  let instant = wall - kyivOffsetMs(new Date(wall));
  instant = wall - kyivOffsetMs(new Date(instant));
  return new Date(instant);
}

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
