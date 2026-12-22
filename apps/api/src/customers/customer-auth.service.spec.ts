import { UnauthorizedException } from '@nestjs/common';
import { FakeRedis } from '../../test/fake-redis.js';
import { CustomerAuthService } from './customer-auth.service.js';
import { CustomerLinks } from './customer-links.js';
import { CustomerSessionStore } from './customer-session.store.js';

const PHONE = '+380671234567';

/** Only `verify`: the other dependencies are not used by it. */
function setup(owners: string[], hasLogin: (id: string) => boolean) {
  const redis = new FakeRedis();
  const links = new CustomerLinks(redis.asRedis());
  const sessions = new CustomerSessionStore(redis.asRedis());
  const signIn = vi.fn(async () => ({ id: owners.shift()! }));
  const customers = { signIn, hasLogin: vi.fn(async (id) => hasLogin(id)) };
  const unused = undefined as never;
  const auth = new CustomerAuthService(
    unused,
    unused,
    links,
    unused,
    sessions,
    customers as never,
    unused,
    unused,
    unused,
  );
  return { auth, links, sessions, signIn, redis };
}

describe('CustomerAuthService.verify', () => {
  it('signs in again when the contact left the account meanwhile', async () => {
    // The phone was removed from c1 after the sign-in found it there.
    const { auth, links, sessions, redis } = setup(
      ['c1', 'c2'],
      (id) => id === 'c2',
    );
    const token = await links.create({ phone: PHONE });
    const result = await auth.verify(token);

    expect(result.customer.id).toBe('c2');
    expect((await sessions.resolve(result.token))?.customerId).toBe('c2');
    expect(await sessions.recentSignIn(result.token)).toBe('phone');
    // The session of c1 is gone, not only its token lost.
    expect(
      redis.keys().filter((k) => k.startsWith('customer-session:')),
    ).toHaveLength(1);
  });

  it('gives up without leaving a session when the contact keeps moving', async () => {
    const { auth, links, signIn, redis } = setup(
      ['c1', 'c2', 'c3', 'c4'],
      () => false,
    );
    const token = await links.create({ email: 'anna@example.com' });
    await expect(auth.verify(token)).rejects.toThrow(UnauthorizedException);
    expect(signIn).toHaveBeenCalledTimes(3);
    expect(
      redis.keys().filter((k) => k.startsWith('customer-session:')),
    ).toEqual([]);
  });
});
