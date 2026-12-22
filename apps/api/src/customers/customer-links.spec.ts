import { FakeRedis } from '../../test/fake-redis.js';
import { CustomerLinks, LINK_TTL_SECONDS, linkKey } from './customer-links.js';

const A = { email: 'a@example.com' };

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

  it('makes a 43-character base64url token and consumes it once', async () => {
    const token = await links.create(A, { returnTo: '/uk/checkout' });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await links.consume(token)).toEqual({
      ...A,
      returnTo: '/uk/checkout',
    });
    expect(await links.consume(token)).toBeNull();
  });

  it('keeps the phone of a phone link', async () => {
    const token = await links.create({ phone: '+380671234567' });
    expect(await links.consume(token)).toEqual({ phone: '+380671234567' });
  });

  it('omits returnTo when none is given', async () => {
    const token = await links.create(A);
    expect(await links.consume(token)).toEqual(A);
  });

  it('keeps earlier links valid when a new one is created', async () => {
    const first = await links.create(A);
    const second = await links.create(A);
    expect(first).not.toBe(second);
    expect(await links.consume(first)).toEqual(A);
    expect(await links.consume(second)).toEqual(A);
  });

  it('expires after the usual or the given time', async () => {
    const usual = await links.create(A);
    const long = await links.create(A, { ttlSeconds: LINK_TTL_SECONDS * 2 });
    const longer = await links.create(A, { ttlSeconds: LINK_TTL_SECONDS * 2 });
    vi.setSystemTime(Date.now() + (LINK_TTL_SECONDS + 1) * 1000);
    expect(await links.consume(usual)).toBeNull();
    expect(await links.consume(long)).toEqual(A);
    vi.setSystemTime(Date.now() + LINK_TTL_SECONDS * 1000);
    expect(await links.consume(longer)).toBeNull();
  });

  it('keeps neither the token nor the email in a key name', async () => {
    const token = await links.create({ email: 'anna@example.com' });
    const [key] = redis.keys();
    expect(key).toBe(linkKey(token));
    expect(key).not.toContain(token);
    expect(key).not.toContain('anna');
  });

  it('peek shows the payload and leaves the link alive', async () => {
    const token = await links.create({ phone: '+380671234567' });
    expect(await links.peek(token)).toEqual({ phone: '+380671234567' });
    expect(await links.consume(token)).toEqual({ phone: '+380671234567' });
    expect(await links.peek(token)).toBeNull();
  });

  it('keeps the account that asked to add the contact', async () => {
    const token = await links.create(A, { addTo: 'c1' });
    expect(await links.peek(token)).toEqual({ ...A, addTo: 'c1' });
  });

  it('returns null for an unknown token and for an entry without a login', async () => {
    expect(await links.consume('x'.repeat(43))).toBeNull();
    await redis.set(linkKey('y'.repeat(43)), '{"returnTo":"/uk"}');
    expect(await links.consume('y'.repeat(43))).toBeNull();
  });
});
