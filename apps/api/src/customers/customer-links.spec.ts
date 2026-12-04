import { FakeRedis } from '../../test/fake-redis.js';
import { CUSTOMER_AUTH_WINDOW_SECONDS } from './customer-auth-limiter.js';
import { CustomerLinks, LINK_TTL_SECONDS, linkKey } from './customer-links.js';

describe('CustomerLinks', () => {
  let redis: FakeRedis;
  let links: CustomerLinks;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    redis = new FakeRedis();
    links = new CustomerLinks(redis.asRedis());
  });
  afterEach(() => vi.useRealTimers());

  it('lives at least as long as the sending window', () => {
    expect(LINK_TTL_SECONDS).toBeGreaterThanOrEqual(
      CUSTOMER_AUTH_WINDOW_SECONDS,
    );
  });

  it('makes a 43-character base64url token and consumes it once', async () => {
    const token = await links.create('a@example.com', '/uk/checkout');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await links.consume(token)).toEqual({
      email: 'a@example.com',
      returnTo: '/uk/checkout',
    });
    expect(await links.consume(token)).toBeNull();
  });

  it('omits returnTo when none is given', async () => {
    const token = await links.create('a@example.com');
    expect(await links.consume(token)).toEqual({ email: 'a@example.com' });
  });

  it('keeps earlier links valid when a new one is created', async () => {
    const first = await links.create('a@example.com');
    const second = await links.create('a@example.com');
    expect(first).not.toBe(second);
    expect(await links.consume(first)).toEqual({ email: 'a@example.com' });
    expect(await links.consume(second)).toEqual({ email: 'a@example.com' });
  });

  it('expires after the TTL', async () => {
    const token = await links.create('a@example.com');
    vi.setSystemTime(Date.now() + (LINK_TTL_SECONDS + 1) * 1000);
    expect(await links.consume(token)).toBeNull();
  });

  it('keeps neither the token nor the email in a key name', async () => {
    const token = await links.create('anna@example.com');
    const [key] = redis.keys();
    expect(key).toBe(linkKey(token));
    expect(key).not.toContain(token);
    expect(key).not.toContain('anna');
  });

  it('returns null for an unknown token', async () => {
    expect(await links.consume('x'.repeat(43))).toBeNull();
  });
});
