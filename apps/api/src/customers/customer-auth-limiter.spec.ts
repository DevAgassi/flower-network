import { HttpException } from '@nestjs/common';
import { FakeRedis } from '../../test/fake-redis.js';
import {
  CUSTOMER_AUTH_WINDOW_SECONDS,
  CustomerAuthLimiter,
  MAX_LINKS_PER_EMAIL,
  sendEmailKey,
} from './customer-auth-limiter.js';

const status = async (promise: Promise<unknown>): Promise<number> => {
  try {
    await promise;
    return 0;
  } catch (err) {
    return (err as HttpException).getStatus();
  }
};

describe('CustomerAuthLimiter', () => {
  let redis: FakeRedis;
  let limiter: CustomerAuthLimiter;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    redis = new FakeRedis();
    limiter = new CustomerAuthLimiter(redis.asRedis());
  });
  afterEach(() => vi.useRealTimers());

  it('allows 3 links per email, then 429', async () => {
    for (let i = 0; i < MAX_LINKS_PER_EMAIL; i++) {
      await limiter.consumeSend('a@example.com');
    }
    expect(await status(limiter.consumeSend('a@example.com'))).toBe(429);
    // Another email is not affected.
    await limiter.consumeSend('b@example.com');
  });

  it('starts over after the 15-minute window', async () => {
    for (let i = 0; i < MAX_LINKS_PER_EMAIL; i++) {
      await limiter.consumeSend('a@example.com');
    }
    vi.setSystemTime(
      new Date(Date.now() + (CUSTOMER_AUTH_WINDOW_SECONDS + 1) * 1000),
    );
    await limiter.consumeSend('a@example.com');
  });

  it('does not put the email in a key name', () => {
    expect(sendEmailKey('anna@example.com')).not.toContain('anna');
  });
});
