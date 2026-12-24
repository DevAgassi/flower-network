import type { StoreOption } from './catalog.functions';

type DayHours = StoreOption['hours'][number];

/** Neighbouring weekdays with the same hours. */
export interface HoursSpan {
  from: number;
  to: number;
  opensAt: string;
  closesAt: string;
}

/**
 * Joins neighbouring weekdays with equal hours: a usual week is two spans
 * instead of seven. A day the store is closed on breaks a span.
 */
export function hoursSpans(hours: readonly DayHours[]): HoursSpan[] {
  const spans: HoursSpan[] = [];
  for (const day of [...hours].sort((a, b) => a.weekday - b.weekday)) {
    const last = spans.at(-1);
    if (
      last &&
      last.to + 1 === day.weekday &&
      last.opensAt === day.opensAt &&
      last.closesAt === day.closesAt
    ) {
      last.to = day.weekday;
    } else {
      spans.push({
        from: day.weekday,
        to: day.weekday,
        opensAt: day.opensAt,
        closesAt: day.closesAt,
      });
    }
  }
  return spans;
}
