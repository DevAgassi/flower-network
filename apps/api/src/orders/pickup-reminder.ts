/** How long before the pickup deadline the reminder is due, at most. */
export const PICKUP_REMINDER_LEAD_MS = 3 * 3_600_000;

/** Less time than this before the deadline: the reminder is dropped as useless. */
export const PICKUP_REMINDER_MIN_LEFT_MS = 15 * 60_000;

/**
 * When to remind about a ready pickup order (NTF-04): `min(3 hours, hold / 2)`
 * before the deadline, so a short hold still gets a reminder in its middle.
 */
export function pickupReminderAt(readyAt: Date, expiresAt: Date): Date {
  const half = Math.floor((expiresAt.getTime() - readyAt.getTime()) / 2);
  const lead = Math.min(PICKUP_REMINDER_LEAD_MS, half);
  return new Date(expiresAt.getTime() - lead);
}
