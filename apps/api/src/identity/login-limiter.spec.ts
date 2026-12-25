import { HttpException } from '@nestjs/common';
import { FakeRedis } from '../../test/fake-redis.js';
import {
  LOGIN_WINDOW_SECONDS,
  LoginLimiter,
  MAX_FAILURES_PER_EMAIL,
  MAX_FAILURES_PER_IP,
} from './login-limiter.js';

const EMAIL = 'olena@example.com';
const IP = '203.0.113.7';

describe('LoginLimiter', () => {
  let limiter: LoginLimiter;
  let redis: FakeRedis;

  /** How many of `attempts` were let through to the password check. */
  const allowed = async (attempts: Promise<void>[]) =>
    (await Promise.allSettled(attempts)).filter((r) => r.status === 'fulfilled')
      .length;
  const begin = (count: number, email = (_: number) => EMAIL, ip = IP) =>
    Array.from({ length: count }, (_, i) => limiter.begin(email(i), ip));

  beforeEach(() => {
    vi.useFakeTimers();
    redis = new FakeRedis();
    limiter = new LoginLimiter(redis.asRedis());
  });
  afterEach(() => vi.useRealTimers());

  it('lets only the allowed number of simultaneous attempts through', async () => {
    expect(await allowed(begin(50))).toBe(MAX_FAILURES_PER_EMAIL);
    expect(await allowed(begin(50, (i) => `${i}@example.com`))).toBe(
      MAX_FAILURES_PER_IP - MAX_FAILURES_PER_EMAIL,
    );
  });

  it('answers 429 until the window of the first attempt ends', async () => {
    await allowed(begin(MAX_FAILURES_PER_EMAIL));
    const refused = await limiter.begin(EMAIL, IP).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(HttpException);
    expect((refused as HttpException).getStatus()).toBe(429);

    vi.advanceTimersByTime(LOGIN_WINDOW_SECONDS * 1000);
    await limiter.begin(EMAIL, IP);
  });

  it('counts retries with a blocked email against nobody else at the address', async () => {
    await allowed(begin(100));
    await limiter.begin('taras@example.com', IP);
  });

  it('forgets the attempts of an email after the right password', async () => {
    await allowed(begin(MAX_FAILURES_PER_EMAIL));
    await limiter.succeed(EMAIL, IP);
    expect(await allowed(begin(10))).toBe(MAX_FAILURES_PER_EMAIL);
  });

  it('gives no extra guesses after a success among refused attempts', async () => {
    await allowed(begin(50));
    await limiter.succeed(EMAIL, IP);
    await limiter.succeed(EMAIL, IP);
    expect(await allowed(begin(50))).toBe(MAX_FAILURES_PER_EMAIL);
  });

  it('does not count successful sign-ins of a shop against its address', async () => {
    for (let i = 0; i < MAX_FAILURES_PER_IP * 2; i++) {
      await limiter.begin(`${i}@example.com`, IP);
      await limiter.succeed(`${i}@example.com`, IP);
    }
  });

  it('takes an attempt back when the password could not be checked', async () => {
    for (let i = 0; i < MAX_FAILURES_PER_EMAIL * 2; i++) {
      await limiter.begin(EMAIL, IP);
      await limiter.cancel(EMAIL, IP);
    }
  });

  it('leaves no counter without an end', async () => {
    await limiter.begin(EMAIL, IP);
    vi.advanceTimersByTime(LOGIN_WINDOW_SECONDS * 1000);
    await limiter.succeed(EMAIL, IP);
    await limiter.cancel(EMAIL, IP);
    expect(redis.keys()).toHaveLength(2);
    for (const key of redis.keys()) expect(redis.ttl(key)).toBeGreaterThan(0);
  });
});
