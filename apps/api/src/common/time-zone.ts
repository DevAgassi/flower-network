const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Offset of `timeZone` from UTC at `instant`, in milliseconds (DST aware). */
export function zoneOffsetMs(timeZone: string, instant: Date): number {
  const parts = Object.fromEntries(
    formatterFor(timeZone)
      .formatToParts(instant)
      .map((p) => [p.type, Number(p.value)]),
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
 * The instant at which the wall clock of `timeZone` (the network time zone
 * from settings) shows `hour:minute` on the calendar day of `day` (a UTC
 * midnight standing for a date). Two passes settle the offset around the DST
 * switches.
 */
export function localTime(
  timeZone: string,
  day: Date,
  hour: number,
  minute = 0,
): Date {
  const wall = day.getTime() + (hour * 60 + minute) * 60_000;
  let instant = wall - zoneOffsetMs(timeZone, new Date(wall));
  instant = wall - zoneOffsetMs(timeZone, new Date(instant));
  return new Date(instant);
}

/** Calendar date of an instant on the wall clock of a time zone. */
export interface LocalDate {
  year: number;
  /** 1..12 */
  month: number;
  day: number;
  /** ISO weekday: 1 = Monday … 7 = Sunday. */
  weekday: number;
}

/** The local calendar date of `instant` in `timeZone` (DST aware). */
export function localDate(timeZone: string, instant: Date): LocalDate {
  const wall = new Date(instant.getTime() + zoneOffsetMs(timeZone, instant));
  return {
    year: wall.getUTCFullYear(),
    month: wall.getUTCMonth() + 1,
    day: wall.getUTCDate(),
    weekday: ((wall.getUTCDay() + 6) % 7) + 1,
  };
}
