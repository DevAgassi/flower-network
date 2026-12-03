import type { ApiSchemas } from '@flower/api-client';

export type ScheduleWindow = ApiSchemas['DeliveryScheduleWindow'];

/** Mirrors the API: at most 12 windows per weekday, capacity 1 … 1000. */
export const MAX_WINDOWS_PER_DAY = 12;
const MAX_CAPACITY = 1000;

/** One window row of the editor, as typed. */
export interface WindowForm {
  /** React key; stable while the row lives. */
  key: string;
  weekday: number;
  startsAt: string;
  endsAt: string;
  capacity: string;
}

export type WindowProblem = 'time' | 'order' | 'overlap' | 'capacity';

/** What `PUT /locations/{id}/delivery-schedule` takes. */
export interface WindowInput {
  weekday: number;
  startsAt: string;
  endsAt: string;
  capacity: number;
}

let nextKey = 0;
const newKey = () => `window-${++nextKey}`;

export function scheduleToForm(
  windows: readonly ScheduleWindow[],
): WindowForm[] {
  return windows.map((w) => ({
    key: newKey(),
    weekday: w.weekday,
    startsAt: w.startsAt,
    endsAt: w.endsAt,
    capacity: String(w.capacity),
  }));
}

/** A new row for `weekday`, after the day's last window when there is one. */
export function emptyWindow(weekday: number): WindowForm {
  return { key: newKey(), weekday, startsAt: '', endsAt: '', capacity: '4' };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Validates the rows and builds the request, ordered by weekday then start;
 * or the problems per row key.
 */
export function formToSchedule(
  rows: readonly WindowForm[],
):
  | { ok: true; windows: WindowInput[] }
  | { ok: false; problems: { key: string; problem: WindowProblem }[] } {
  const problems: { key: string; problem: WindowProblem }[] = [];
  const windows: (WindowInput & { key: string })[] = [];
  for (const row of rows) {
    const startsAt = row.startsAt.trim();
    const endsAt = row.endsAt.trim();
    const capacity = /^\d{1,4}$/.test(row.capacity.trim())
      ? Number(row.capacity)
      : NaN;
    let ok = true;
    if (!TIME.test(startsAt) || !TIME.test(endsAt)) {
      problems.push({ key: row.key, problem: 'time' });
      ok = false;
    } else if (startsAt >= endsAt) {
      problems.push({ key: row.key, problem: 'order' });
      ok = false;
    }
    if (!(capacity >= 1 && capacity <= MAX_CAPACITY)) {
      problems.push({ key: row.key, problem: 'capacity' });
      ok = false;
    }
    if (ok) {
      windows.push({
        key: row.key,
        weekday: row.weekday,
        startsAt,
        endsAt,
        capacity,
      });
    }
  }
  windows.sort(
    (a, b) => a.weekday - b.weekday || (a.startsAt < b.startsAt ? -1 : 1),
  );
  for (let i = 1; i < windows.length; i++) {
    const prev = windows[i - 1]!;
    const current = windows[i]!;
    if (prev.weekday === current.weekday && current.startsAt < prev.endsAt) {
      problems.push({ key: current.key, problem: 'overlap' });
    }
  }
  if (problems.length) return { ok: false, problems };
  return {
    ok: true,
    windows: windows.map(({ key: _key, ...window }) => window),
  };
}

/** Rows of one weekday, in the order they are shown. */
export const rowsOfDay = (rows: readonly WindowForm[], weekday: number) =>
  rows.filter((r) => r.weekday === weekday);
