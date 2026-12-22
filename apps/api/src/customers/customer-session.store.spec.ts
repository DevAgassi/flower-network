import { FakeRedis } from '../../test/fake-redis.js';
import {
  CUSTOMER_SESSION_ABSOLUTE_TTL_SECONDS,
  CUSTOMER_SESSION_IDLE_TTL_SECONDS,
  CustomerSessionStore,
  customerSessionsKey,
  RECENT_SIGN_IN_SECONDS,
} from './customer-session.store.js';

const DAY = 24 * 60 * 60 * 1000;

describe('CustomerSessionStore', () => {
  let redis: FakeRedis;
  let store: CustomerSessionStore;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    redis = new FakeRedis();
    store = new CustomerSessionStore(redis.asRedis());
  });
  afterEach(() => vi.useRealTimers());

  it('creates a 43-character token and resolves it', async () => {
    const { token, expiresAt } = await store.create('c1', 'email');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(expiresAt.getTime()).toBe(
      Date.now() + CUSTOMER_SESSION_IDLE_TTL_SECONDS * 1000,
    );
    expect((await store.resolve(token))?.customerId).toBe('c1');
  });

  it('uses its own key namespace and never stores the token', async () => {
    const { token } = await store.create('c1', 'email');
    const keys = redis.keys();
    expect(keys.some((k) => k.startsWith('customer-session:'))).toBe(true);
    expect(keys.some((k) => k.startsWith('customer-sessions:c1'))).toBe(true);
    expect(keys.every((k) => !k.startsWith('session:'))).toBe(true);
    expect(keys.join(' ')).not.toContain(token);
  });

  it('is not a staff session', async () => {
    const { token } = await store.create('c1', 'email');
    const { SessionStore } = await import('../identity/session.store.js');
    expect(await new SessionStore(redis.asRedis()).resolve(token)).toBeNull();
  });

  it('returns null for an unknown token', async () => {
    expect(await store.resolve('x'.repeat(43))).toBeNull();
  });

  it('ends after 30 idle days and extends while used', async () => {
    const { token } = await store.create('c1', 'email');
    vi.setSystemTime(Date.now() + 29 * DAY);
    expect(await store.resolve(token)).not.toBeNull(); // extends
    vi.setSystemTime(Date.now() + 29 * DAY);
    expect(await store.resolve(token)).not.toBeNull();
    vi.setSystemTime(Date.now() + 31 * DAY);
    expect(await store.resolve(token)).toBeNull();
  });

  it('ends 90 days after sign-in however active it is', async () => {
    const { token } = await store.create('c1', 'email');
    for (let day = 25; day < 90; day += 25) {
      vi.setSystemTime(new Date('2026-01-01T10:00:00Z').getTime() + day * DAY);
      expect(await store.resolve(token)).not.toBeNull();
    }
    vi.setSystemTime(
      new Date('2026-01-01T10:00:00Z').getTime() +
        (CUSTOMER_SESSION_ABSOLUTE_TTL_SECONDS + 1) * 1000,
    );
    expect(await store.resolve(token)).toBeNull();
  });

  it('never extends past the absolute end', async () => {
    const start = new Date('2026-01-01T10:00:00Z').getTime();
    const { token } = await store.create('c1', 'email');
    for (const day of [25, 50, 75]) {
      vi.setSystemTime(start + day * DAY);
      await store.resolve(token);
    }
    vi.setSystemTime(start + 85 * DAY);
    const session = await store.resolve(token);
    expect(session!.expiresAt.getTime()).toBe(start + 90 * DAY);
  });

  it('is a recent sign-in for 30 minutes, and use does not extend it', async () => {
    const { token } = await store.create('c1', 'phone');
    expect(await store.recentSignIn(token)).toBe('phone');
    vi.setSystemTime(Date.now() + RECENT_SIGN_IN_SECONDS * 1000 - 1);
    expect(await store.resolve(token)).not.toBeNull();
    expect(await store.recentSignIn(token)).toBe('phone');
    vi.setSystemTime(Date.now() + 1);
    expect(await store.resolve(token)).not.toBeNull();
    expect(await store.recentSignIn(token)).toBeNull();
  });

  it('is never recent without knowing how it was signed in', async () => {
    expect(await store.recentSignIn('x'.repeat(43))).toBeNull();
    const { token } = await store.create('c1', 'email');
    const key = redis.keys().find((k) => k.startsWith('customer-session:'))!;
    // A session created before IAM-09.
    await redis.hset(key, { signedInBy: '' });
    expect(await store.recentSignIn(token)).toBeNull();
  });

  it('revokeOthers keeps only the given session', async () => {
    const kept = await store.create('c1', 'email');
    const other = await store.create('c1', 'phone');
    const stranger = await store.create('c2', 'phone');
    await store.revokeOthers('c1', kept.token);
    expect(await store.resolve(kept.token)).not.toBeNull();
    expect(await store.resolve(other.token)).toBeNull();
    expect(await store.resolve(stranger.token)).not.toBeNull();
    // The kept one is still in the set, so `revokeAll` finds it.
    await store.revokeOthers('c1', kept.token);
    await store.revokeAll('c1');
    expect(await store.resolve(kept.token)).toBeNull();
  });

  it('revoke ends one session, revokeAll all of the customer', async () => {
    const a = await store.create('c1', 'email');
    const b = await store.create('c1', 'email');
    const other = await store.create('c2', 'phone');
    await store.revoke(a.token);
    expect(await store.resolve(a.token)).toBeNull();
    expect(await store.resolve(b.token)).not.toBeNull();

    await store.revokeAll('c1');
    expect(await store.resolve(b.token)).toBeNull();
    expect(await redis.smembers(customerSessionsKey('c1'))).toEqual([]);
    expect(await store.resolve(other.token)).not.toBeNull();
  });
});
