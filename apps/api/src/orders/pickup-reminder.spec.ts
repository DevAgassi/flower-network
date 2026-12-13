import { describe, expect, it } from 'vitest';
import { pickupReminderAt } from './pickup-reminder.js';

const HOUR = 3_600_000;
const readyAt = new Date('2026-12-05T10:00:00.000Z');
const after = (hours: number) => new Date(readyAt.getTime() + hours * HOUR);

describe('pickupReminderAt', () => {
  it.each([
    [24, 3],
    [1, 0.5],
    [6, 3],
    [5, 2.5],
    [168, 3],
  ])('a %s h hold reminds %s h before the deadline', (hold, lead) => {
    const expires = after(hold);
    expect(pickupReminderAt(readyAt, expires).getTime()).toBe(
      expires.getTime() - lead * HOUR,
    );
  });

  it('always falls between the ready time and the deadline', () => {
    for (const hold of [1, 2, 3, 5, 6, 7, 24, 168]) {
      const expires = after(hold);
      const at = pickupReminderAt(readyAt, expires);
      expect(at.getTime()).toBeGreaterThan(readyAt.getTime());
      expect(at.getTime()).toBeLessThan(expires.getTime());
    }
  });
});
