import { FakeRedis } from '../../test/fake-redis.js';
import {
  DEFAULT_GROUP_LIMITS,
  type RateLimitPolicy,
} from './rate-limit.policy.js';
import { RateLimiter, rateLimitKey } from './rate-limiter.js';

const policy: RateLimitPolicy = {
  enabled: true,
  groups: {
    ...DEFAULT_GROUP_LIMITS,
    read: { limit: 3, windowSeconds: 60 },
    search: { limit: 1, windowSeconds: 600 },
  },
};

describe('RateLimiter', () => {
  let redis: FakeRedis;
  let limiter: RateLimiter;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    redis = new FakeRedis();
    limiter = new RateLimiter(redis.asRedis(), policy);
  });
  afterEach(() => vi.useRealTimers());

  it('lets requests through up to the limit, then reports the group', async () => {
    for (let i = 0; i < 3; i++) {
      expect(await limiter.consume(['read'], '203.0.113.7')).toBeUndefined();
    }
    expect(await limiter.consume(['read'], '203.0.113.7')).toEqual({
      group: 'read',
      retryAfterSeconds: 60,
    });
  });

  it('starts the window with the first request and does not extend it', async () => {
    await limiter.consume(['read'], 'c');
    vi.advanceTimersByTime(45_000);
    for (let i = 0; i < 3; i++) await limiter.consume(['read'], 'c');
    expect(await limiter.consume(['read'], 'c')).toEqual({
      group: 'read',
      retryAfterSeconds: 15,
    });
    expect(redis.ttl(rateLimitKey('read', 'c'))).toBe(15);
  });

  it('rounds Retry-After up, so a client that honours it is not early', async () => {
    await limiter.consume(['read'], 'c');
    vi.advanceTimersByTime(44_500);
    for (let i = 0; i < 3; i++) await limiter.consume(['read'], 'c');
    expect(await limiter.consume(['read'], 'c')).toEqual({
      group: 'read',
      retryAfterSeconds: 16,
    });
  });

  it('opens again when the window ends', async () => {
    for (let i = 0; i < 4; i++) await limiter.consume(['read'], 'c');
    vi.advanceTimersByTime(60_000);
    expect(await limiter.consume(['read'], 'c')).toBeUndefined();
  });

  it('counts clients separately', async () => {
    for (let i = 0; i < 3; i++) await limiter.consume(['read'], 'a');
    expect(await limiter.consume(['read'], 'b')).toBeUndefined();
    expect(await limiter.consume(['read'], 'a')).toMatchObject({
      group: 'read',
    });
  });

  it('counts every group and reports the one that blocks longest', async () => {
    expect(await limiter.consume(['read', 'search'], 'c')).toBeUndefined();
    vi.advanceTimersByTime(10_000);
    await limiter.consume(['read'], 'c');
    await limiter.consume(['read'], 'c');
    // read: 4 > 3 (50 s left); search: 2 > 1 (590 s left).
    expect(await limiter.consume(['read', 'search'], 'c')).toEqual({
      group: 'search',
      retryAfterSeconds: 590,
    });
  });

  it('does nothing without groups', async () => {
    expect(await limiter.consume([], 'c')).toBeUndefined();
    expect(redis.keys()).toEqual([]);
  });

  it('throws when Redis fails', async () => {
    const failing = {
      multi: () => ({
        incr() {
          return this;
        },
        expire() {
          return this;
        },
        pttl() {
          return this;
        },
        exec: async () => [[new Error('down'), null]],
      }),
    };
    const broken = new RateLimiter(failing as never, policy);
    await expect(broken.consume(['read'], 'c')).rejects.toThrow('down');
  });
});
