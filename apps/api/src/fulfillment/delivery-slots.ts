import { localDate, localTime } from '../common/time-zone.js';

/** A slot stops taking orders this long before it starts. */
export const SLOT_LEAD_MINUTES = 60;
/** How many local dates ahead slots are listed and bookable. */
export const SLOT_HORIZON_DAYS = 14;

const DAY_MS = 86_400_000;

/** A weekly window of the store's schedule. */
export interface ScheduleWindow {
  /** ISO weekday, 1 = Monday. */
  weekday: number;
  /** Wall-clock `HH:MM` or `HH:MM:SS` in the network time zone. */
  startsAt: string;
  endsAt: string;
  capacity: number;
}

/** A materialized slot row: its override and booked count. */
export interface SlotRowState {
  startsAt: Date;
  /** Override; null takes the schedule's capacity, 0 closes the slot. */
  capacity: number | null;
  booked: number;
}

export interface Slot {
  startsAt: Date;
  endsAt: Date;
  /** Effective capacity: the override, else the schedule's. */
  capacity: number;
  booked: number;
  overridden: boolean;
  available: boolean;
}

export interface FoundWindow {
  startsAt: Date;
  endsAt: Date;
  scheduleCapacity: number;
}

function parseTime(value: string): { hour: number; minute: number } {
  const [hour, minute] = value.split(':').map(Number);
  return { hour: hour!, minute: minute! };
}

function windowOn(
  timeZone: string,
  day: Date,
  w: ScheduleWindow,
): { startsAt: Date; endsAt: Date } {
  const start = parseTime(w.startsAt);
  const end = parseTime(w.endsAt);
  return {
    startsAt: localTime(timeZone, day, start.hour, start.minute),
    endsAt: localTime(timeZone, day, end.hour, end.minute),
  };
}

/** UTC midnight standing for the local calendar date of `instant`. */
function localDay(timeZone: string, instant: Date): Date {
  const d = localDate(timeZone, instant);
  return new Date(Date.UTC(d.year, d.month - 1, d.day));
}

const isoWeekday = (day: Date) => ((day.getUTCDay() + 6) % 7) + 1;

const byStart = (a: ScheduleWindow, b: ScheduleWindow) =>
  a.startsAt < b.startsAt ? -1 : a.startsAt > b.startsAt ? 1 : 0;

/**
 * The concrete slots of the next `days` local dates (today included): each
 * schedule window of the date, minus those starting less than the lead time
 * from `now`, merged with the stored rows (override, booked).
 */
export function computeSlots(input: {
  schedule: readonly ScheduleWindow[];
  rows: readonly SlotRowState[];
  timeZone: string;
  now: Date;
  days?: number;
}): Slot[] {
  const { schedule, rows, timeZone, now, days = SLOT_HORIZON_DAYS } = input;
  const byInstant = new Map(rows.map((r) => [r.startsAt.getTime(), r]));
  const windows = [...schedule].sort(byStart);
  const today = localDay(timeZone, now);
  const slots: Slot[] = [];
  for (let i = 0; i < days; i++) {
    const day = new Date(today.getTime() + i * DAY_MS);
    for (const w of windows) {
      if (w.weekday !== isoWeekday(day)) continue;
      const { startsAt, endsAt } = windowOn(timeZone, day, w);
      if (startsAt.getTime() - now.getTime() < SLOT_LEAD_MINUTES * 60_000) {
        continue;
      }
      const row = byInstant.get(startsAt.getTime());
      const capacity = row?.capacity ?? w.capacity;
      const booked = row?.booked ?? 0;
      slots.push({
        startsAt,
        endsAt,
        capacity,
        booked,
        overridden: row?.capacity != null,
        available: booked < capacity,
      });
    }
  }
  return slots;
}

/**
 * The schedule window whose start on its local date is exactly `slotStart`.
 * `'unknown'`: no such window, or beyond the horizon; `'too_late'`: starts
 * less than `leadMinutes` from `now` (staff overrides pass 0, which only
 * refuses past slots).
 */
export function findWindow(
  schedule: readonly ScheduleWindow[],
  timeZone: string,
  slotStart: Date,
  now: Date,
  leadMinutes = SLOT_LEAD_MINUTES,
): FoundWindow | 'unknown' | 'too_late' {
  const day = localDay(timeZone, slotStart);
  const offset = Math.round(
    (day.getTime() - localDay(timeZone, now).getTime()) / DAY_MS,
  );
  if (offset < 0 || offset >= SLOT_HORIZON_DAYS) {
    return offset < 0 ? 'too_late' : 'unknown';
  }
  for (const w of schedule) {
    if (w.weekday !== isoWeekday(day)) continue;
    const found = windowOn(timeZone, day, w);
    if (found.startsAt.getTime() !== slotStart.getTime()) continue;
    if (slotStart.getTime() - now.getTime() < leadMinutes * 60_000) {
      return 'too_late';
    }
    return { ...found, scheduleCapacity: w.capacity };
  }
  return 'unknown';
}
