import type { StoreOption } from './catalog.functions';

type DayHours = StoreOption['hours'][number];

/** Neighbouring weekdays with the same hours. */
export interface HoursSpan {
  from: number;
  to: number;
  opensAt: string;
  closesAt: string;
}

/** Wall clock of the network: ISO weekday (1 is Monday) and `HH:MM`. */
export interface NetworkClock {
  weekday: number;
  time: string;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** What the clock shows in a time zone at that instant. */
export function clockIn(instant: Date, timeZone: string): NetworkClock {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return {
    weekday: WEEKDAYS.indexOf(part('weekday')) + 1,
    time: `${part('hour')}:${part('minute')}`,
  };
}

/** When a store can be visited next. */
export type Opening =
  | { kind: 'openUntil'; time: string }
  | { kind: 'today'; time: string }
  | { kind: 'tomorrow'; time: string }
  | { kind: 'weekday'; weekday: number; time: string };

/** Open now, later today, or the first working day after it; null without hours. */
export function nextOpening(
  hours: readonly DayHours[],
  now: NetworkClock,
): Opening | null {
  const shifts = (weekday: number) =>
    hours
      .filter((h) => h.weekday === weekday)
      .sort((a, b) => a.opensAt.localeCompare(b.opensAt));

  const today = shifts(now.weekday).find((h) => now.time < h.closesAt);
  if (today) {
    return now.time < today.opensAt
      ? { kind: 'today', time: today.opensAt }
      : { kind: 'openUntil', time: today.closesAt };
  }
  // Up to the same weekday of the next week: a store may work one day a week.
  for (let days = 1; days <= 7; days++) {
    const weekday = ((now.weekday - 1 + days) % 7) + 1;
    const first = shifts(weekday)[0];
    if (!first) continue;
    return days === 1
      ? { kind: 'tomorrow', time: first.opensAt }
      : { kind: 'weekday', weekday, time: first.opensAt };
  }
  return null;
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
