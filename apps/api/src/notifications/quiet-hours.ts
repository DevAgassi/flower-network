import { localDate, localTime, zoneOffsetMs } from '../common/time-zone.js';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Phone messages that can wait are held from 21:00 to 08:00 network time. */
export const QUIET_FROM_HOUR = 21;
export const QUIET_UNTIL_HOUR = 8;

/**
 * When a message that can wait may reach a phone: `now` in the daytime, else
 * the end of the quiet hours in the network time zone.
 */
export function nextDaytime(now: Date, timeZone: string): Date {
  const wall = now.getTime() + zoneOffsetMs(timeZone, now);
  const hour = Math.floor((wall % DAY_MS) / HOUR_MS);
  if (hour >= QUIET_UNTIL_HOUR && hour < QUIET_FROM_HOUR) return now;
  const { year, month, day } = localDate(timeZone, now);
  const morning = Date.UTC(
    year,
    month - 1,
    hour >= QUIET_FROM_HOUR ? day + 1 : day,
  );
  return localTime(timeZone, new Date(morning), QUIET_UNTIL_HOUR);
}
