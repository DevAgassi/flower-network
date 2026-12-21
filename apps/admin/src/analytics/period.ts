/**
 * Pure helpers of the analytics screen. Business dates are plain
 * `YYYY-MM-DD` strings; date arithmetic runs on UTC midnights, never on the
 * browser's local time, so a daylight-saving shift cannot move a date.
 */

const DAY_MS = 86_400_000;

/** Adds `days` (may be negative) to a `YYYY-MM-DD` date. */
export function addDays(date: string, days: number): string {
  const time = Date.parse(`${date}T00:00:00Z`) + days * DAY_MS;
  return new Date(time).toISOString().slice(0, 10);
}

export const PRESETS = ['today', 'last7', 'last30', 'thisMonth'] as const;
export type Preset = (typeof PRESETS)[number];

export interface Period {
  from: string;
  to: string;
}

/** The period of a preset, ending on `today` (the network's today from the API). */
export function presetPeriod(preset: Preset, today: string): Period {
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'last7':
      return { from: addDays(today, -6), to: today };
    case 'last30':
      return { from: addDays(today, -29), to: today };
    case 'thisMonth':
      return { from: `${today.slice(0, 8)}01`, to: today };
  }
}

/** Whether the shown period is exactly the preset's. */
export function isPreset(
  preset: Preset,
  period: Period,
  today: string,
): boolean {
  const expected = presetPeriod(preset, today);
  return expected.from === period.from && expected.to === period.to;
}

/**
 * `margin * 100 / netRevenue` rounded to one decimal, half away from zero,
 * from money strings with `BigInt`; null when net revenue is 0. A plain
 * number (a ratio, not money), formatted by the caller for the locale.
 */
export function marginPercent(
  margin: string,
  netRevenue: string,
): number | null {
  const m = BigInt(margin);
  const n = BigInt(netRevenue);
  if (n === 0n) return null;
  const negative = m < 0n !== n < 0n;
  const absM = m < 0n ? -m : m;
  const absN = n < 0n ? -n : n;
  // Tenths of a percent: round(absM * 1000 / absN).
  const tenths = (absM * 2000n + absN) / (2n * absN);
  const value = Number(tenths) / 10;
  return negative && tenths !== 0n ? -value : value;
}
