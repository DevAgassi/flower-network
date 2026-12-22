import { HttpException, Logger } from '@nestjs/common';
import { FakeRedis } from '../../test/fake-redis.js';
import type { AppConfigService } from '../config/app-config.module.js';
import {
  CUSTOMER_AUTH_WINDOW_SECONDS,
  CustomerAuthLimiter,
  MAX_LINKS_PER_EMAIL,
  MAX_LINKS_PER_PHONE,
  PHONE_LINK_WINDOW_SECONDS,
  PHONE_TOTAL_WINDOW_SECONDS,
  sendEmailKey,
  sendPhoneKey,
} from './customer-auth-limiter.js';
import { LINK_TTL_SECONDS } from './customer-links.js';

const PHONES_PER_HOUR = 3;
const A = { email: 'a@example.com' };
const PHONE = { phone: '+380671234567' };

const status = async (promise: Promise<unknown>): Promise<number> => {
  try {
    await promise;
    return 0;
  } catch (err) {
    return (err as HttpException).getStatus();
  }
};

const pass = (seconds: number) =>
  vi.setSystemTime(new Date(Date.now() + seconds * 1000));

describe('CustomerAuthLimiter', () => {
  let limiter: CustomerAuthLimiter;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    limiter = new CustomerAuthLimiter(new FakeRedis().asRedis(), {
      get: () => PHONES_PER_HOUR,
    } as unknown as AppConfigService);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('allows 3 links per email, then 429', async () => {
    for (let i = 0; i < MAX_LINKS_PER_EMAIL; i++) {
      await limiter.consumeSend(A);
    }
    expect(await status(limiter.consumeSend(A))).toBe(429);
    // Another email is not affected.
    await limiter.consumeSend({ email: 'b@example.com' });
  });

  it('starts over after the 15-minute window', async () => {
    for (let i = 0; i < MAX_LINKS_PER_EMAIL; i++) {
      await limiter.consumeSend(A);
    }
    pass(CUSTOMER_AUTH_WINDOW_SECONDS + 1);
    await limiter.consumeSend(A);
  });

  it('allows 5 links per phone in 24 hours, then 429', async () => {
    for (let i = 0; i < MAX_LINKS_PER_PHONE; i++) {
      await limiter.consumeSend(PHONE);
      pass(60 * 60);
    }
    expect(await status(limiter.consumeSend(PHONE))).toBe(429);
    await limiter.consumeSend({ phone: '+380501234567' });
    pass(PHONE_LINK_WINDOW_SECONDS);
    await limiter.consumeSend(PHONE);
  });

  it.each([
    ['email', A, MAX_LINKS_PER_EMAIL, CUSTOMER_AUTH_WINDOW_SECONDS],
    ['phone', PHONE, MAX_LINKS_PER_PHONE, PHONE_LINK_WINDOW_SECONDS],
  ])(
    'while the limit of an %s blocks, the last link is still alive',
    async (_kind, login, limit, windowSeconds) => {
      const startedAt = Date.now();
      let ttl = 0;
      for (let i = 0; i < limit; i++) {
        pass(30);
        ttl = await limiter.consumeSend(login);
        if (i < limit - 1) expect(ttl).toBe(LINK_TTL_SECONDS);
      }
      const linkEndsAt = Date.now() + ttl * 1000;

      // The window starts with the first request, 30 seconds after the start.
      expect(linkEndsAt).toBeGreaterThanOrEqual(
        startedAt + (30 + windowSeconds) * 1000,
      );
    },
  );

  it('gives the last link of a window the usual time when it ends soon', async () => {
    for (let i = 1; i < MAX_LINKS_PER_PHONE; i++) {
      await limiter.consumeSend(PHONE);
    }
    pass(PHONE_LINK_WINDOW_SECONDS - 60);
    expect(await limiter.consumeSend(PHONE)).toBe(LINK_TTL_SECONDS);
  });

  it('stops phone links of the whole network over the hourly limit and logs it once', async () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockReturnValue();
    for (let i = 0; i < PHONES_PER_HOUR; i++) {
      await limiter.consumePhoneBudget(PHONE.phone);
    }
    expect(log).not.toHaveBeenCalled();
    expect(await status(limiter.consumePhoneBudget(PHONE.phone))).toBe(429);
    expect(await status(limiter.consumePhoneBudget(PHONE.phone))).toBe(429);
    expect(log).toHaveBeenCalledTimes(1);

    pass(PHONE_TOTAL_WINDOW_SECONDS + 1);
    await limiter.consumePhoneBudget(PHONE.phone);
  });

  it('refuses a number over its limit without spending the limit of the network', async () => {
    const other = '+380501234567';
    for (let i = 0; i < MAX_LINKS_PER_PHONE; i++) {
      await limiter.consumeSend(PHONE);
    }
    for (let i = 0; i <= PHONES_PER_HOUR; i++) {
      expect(await status(limiter.consumePhoneBudget(PHONE.phone))).toBe(429);
    }
    await limiter.consumePhoneBudget(other);
  });

  it('puts neither the email nor the phone in a key name', () => {
    expect(sendEmailKey('anna@example.com')).not.toContain('anna');
    expect(sendPhoneKey(PHONE.phone)).not.toContain('671234567');
  });
});
