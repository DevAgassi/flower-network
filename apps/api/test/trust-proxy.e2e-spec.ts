// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { createHash, randomInt, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { applyTrustProxy } from '../src/http/trust-proxy.js';
import { MAX_FAILURES_PER_IP } from '../src/identity/login-limiter.js';
import { REDIS } from '../src/redis/redis.module.js';

/** A client address from the documentation range 2001:db8::/32, unique per run. */
function clientIp(): string {
  return `2001:db8:${randomInt(0x10000).toString(16)}:${randomInt(0x10000).toString(16)}::1`;
}

const ipKey = (ip: string) => `login-fail:ip:${ip}`;
const emailKey = (email: string) =>
  `login-fail:email:${createHash('sha256').update(email).digest('hex')}`;

describe('Client address behind a proxy (e2e)', () => {
  const apps: NestExpressApplication[] = [];
  const redisKeys: string[] = [];
  let redis: Redis;

  async function createApp(
    trustProxy: string[] | false,
  ): Promise<NestExpressApplication> {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleRef.createNestApplication<NestExpressApplication>();
    applyTrustProxy(app, trustProxy);
    await app.init();
    apps.push(app);
    redis = app.get(REDIS);
    return app;
  }

  /** A failed login (unknown email) claiming to come from `forwardedFor`. */
  function failedLogin(app: NestExpressApplication, forwardedFor: string) {
    const email = `e2e-${randomUUID()}@example.com`;
    redisKeys.push(emailKey(email), ipKey(forwardedFor));
    return request(app.getHttpServer())
      .post('/auth/login')
      .set('X-Forwarded-For', forwardedFor)
      .send({ email, password: 'wrong-password' });
  }

  afterAll(async () => {
    if (redisKeys.length) await redis.del(...redisKeys);
    for (const app of apps) await app.close();
  });

  it('counts failed logins per forwarded address when the peer is a trusted hop', async () => {
    const app = await createApp(['loopback']);
    const ipA = clientIp();
    const ipB = clientIp();

    for (let i = 0; i < MAX_FAILURES_PER_IP; i++) {
      await failedLogin(app, ipA).expect(401);
    }
    await failedLogin(app, ipA).expect(429);
    // Another browser behind the same admin server is not locked out.
    await failedLogin(app, ipB).expect(401);
  }, 60_000);

  it('uses the address behind the trusted hop when the chain has several entries', async () => {
    const app = await createApp(['loopback']);
    const ipA = clientIp();
    const forged = clientIp();
    // The browser forged `forged`; the admin server appended the real address.
    const chain = `${forged}, ${ipA}`;
    redisKeys.push(ipKey(forged));

    await failedLogin(app, chain).expect(401);

    expect(await redis.get(ipKey(ipA))).toBe('1');
    expect(await redis.get(ipKey(forged))).toBeNull();
  });

  it('ignores X-Forwarded-For when no proxy is trusted', async () => {
    const app = await createApp(false);
    const ipA = clientIp();
    const peerKeys = ['::ffff:127.0.0.1', '127.0.0.1', '::1'].map(ipKey);
    redisKeys.push(...peerKeys);

    await failedLogin(app, ipA).expect(401);

    expect(await redis.get(ipKey(ipA))).toBeNull();
    const counters = await redis.mget(...peerKeys);
    expect(counters.some((value) => Number(value) >= 1)).toBe(true);
  });
});
