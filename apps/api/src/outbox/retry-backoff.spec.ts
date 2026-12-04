import {
  NOTIFICATION_RETRY_BACKOFF,
  NOTIFICATIONS_REQUESTED_TOPIC,
} from '../notifications/notification-channel.js';
import { retryBackoff } from './outbox.module.js';

describe('retryBackoff', () => {
  it('waits 0.5-1 s, doubling to a cap of 5 min, for ordinary topics', () => {
    for (const [attempt, max] of [
      [1, 1_000],
      [2, 2_000],
      [5, 16_000],
      [30, 300_000],
    ] as const) {
      for (let i = 0; i < 20; i++) {
        const wait = retryBackoff(attempt, 'catalog.media.deleted');
        expect(wait).toBeGreaterThanOrEqual(max / 2);
        expect(wait).toBeLessThanOrEqual(max);
      }
    }
  });

  it('spreads notification retries over minutes, capped at 10 min', () => {
    const wait = (attempt: number) =>
      retryBackoff(attempt, NOTIFICATIONS_REQUESTED_TOPIC, {
        [NOTIFICATIONS_REQUESTED_TOPIC]: NOTIFICATION_RETRY_BACKOFF,
      });
    expect(wait(1)).toBeGreaterThanOrEqual(15_000);
    expect(wait(1)).toBeLessThanOrEqual(30_000);
    expect(wait(7)).toBeGreaterThanOrEqual(300_000);
    expect(wait(7)).toBeLessThanOrEqual(600_000);
  });
});
