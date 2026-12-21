// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomInt, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Registry } from '@prometheus-io/client';
import { inArray } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { sendEmailKey } from '../src/customers/customer-auth-limiter.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { applyTrustProxy } from '../src/http/trust-proxy.js';
import { notifications } from '../src/notifications/notifications.schema.js';
import { clientAddressKey } from '../src/rate-limit/client-address.js';
import {
  DEFAULT_GROUP_LIMITS,
  RATE_LIMIT_POLICY,
  type RateLimitGroup,
  type GroupLimit,
} from '../src/rate-limit/rate-limit.policy.js';
import { rateLimitKey } from '../src/rate-limit/rate-limiter.js';
import { REDIS } from '../src/redis/redis.module.js';

/**
 * Limits of the test apps: small, so a few requests cross them; a long
 * window, so a slow run cannot reach its end between them.
 */
const READ = { limit: 3, windowSeconds: 60 };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Rate limits (e2e)', () => {
  const apps: NestExpressApplication[] = [];
  const used = new Set<string>();
  const emails = new Set<string>();
  let app: NestExpressApplication;
  let redis: Redis;
  let db: Database;

  /** An app with the real modules and a policy of small limits. */
  async function createApp(
    overrides: Partial<Record<RateLimitGroup, GroupLimit>> = {},
  ): Promise<NestExpressApplication> {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RATE_LIMIT_POLICY)
      .useValue({
        enabled: true,
        groups: {
          ...DEFAULT_GROUP_LIMITS,
          read: READ,
          search: { limit: 1, windowSeconds: 60 },
          'link-send': { limit: 4, windowSeconds: 60 },
          ...overrides,
        },
      })
      .compile();
    const created = moduleRef.createNestApplication<NestExpressApplication>();
    // `main` does this from TRUST_PROXY (loopback by default in development).
    applyTrustProxy(created, ['loopback']);
    await created.init();
    apps.push(created);
    return created;
  }

  /** A fresh TEST-NET-2 address; its counters are removed in afterAll. */
  const ipv4 = () => {
    let ip: string;
    do ip = `198.51.100.${randomInt(1, 255)}`;
    while (used.has(ip));
    used.add(ip);
    return ip;
  };

  /** A fresh address in 2001:db8::/32; `host` picks the address inside the /64. */
  const ipv6Network = () => {
    const prefix = `2001:db8:${randomInt(0x10000).toString(16)}:${randomInt(0x10000).toString(16)}`;
    return (host: number) => {
      const ip = `${prefix}::${host}`;
      used.add(ip);
      return ip;
    };
  };

  const get = (
    target: NestExpressApplication,
    path: string,
    ip: string,
  ): request.Test =>
    request(target.getHttpServer()).get(path).set('X-Forwarded-For', ip);

  const linkFor = (
    target: NestExpressApplication,
    ip: string,
    email: string,
  ) => {
    emails.add(email);
    return request(target.getHttpServer())
      .post('/customer-auth/link')
      .set('X-Forwarded-For', ip)
      .send({ email });
  };

  const newEmail = () => `e2e-rate-${randomUUID()}@example.com`;

  beforeAll(async () => {
    app = await createApp();
    redis = app.get(REDIS);
    db = app.get(DATABASE);
  });

  afterAll(async () => {
    const keys = (
      await Promise.all(
        [...used].map((ip) => redis.keys(`rate:*:${clientAddressKey(ip)}`)),
      )
    ).flat();
    if (keys.length) await redis.del(...keys);
    if (emails.size) {
      await db
        .delete(notifications)
        .where(inArray(notifications.recipient, [...emails]));
      await redis.del(...[...emails].map(sendEmailKey));
    }
    for (const created of apps) await created.close();
  });

  it('answers 429 with Retry-After over a limit and leaves other addresses alone', async () => {
    const ip = ipv4();
    for (let i = 0; i < READ.limit; i++) {
      await get(app, '/settings', ip).expect(200);
    }

    const rejected = await get(app, '/settings', ip).expect(429);

    const retryAfter = rejected.headers['retry-after'];
    expect(retryAfter).toMatch(/^\d+$/);
    expect(Number(retryAfter)).toBeGreaterThanOrEqual(1);
    expect(Number(retryAfter)).toBeLessThanOrEqual(READ.windowSeconds);
    expect(rejected.body).toMatchObject({
      statusCode: 429,
      message: expect.any(String),
    });
    await get(app, '/settings', ipv4()).expect(200);
  });

  it('starts a new window when the window ends', async () => {
    const ip = ipv4();
    for (let i = 0; i < READ.limit; i++) {
      await get(app, '/settings', ip).expect(200);
    }
    await get(app, '/settings', ip).expect(429);

    // The window is a key TTL: end it now instead of waiting a minute (a
    // short window would make the requests above race its end).
    await redis.pexpire(rateLimitKey('read', clientAddressKey(ip)), 200);
    await sleep(300);

    await get(app, '/settings', ip).expect(200);
  });

  it('shares the count between two app instances on the same Redis', async () => {
    const second = await createApp();
    const ip = ipv4();

    const statuses: number[] = [];
    for (let i = 0; i < READ.limit + 2; i++) {
      const target = i % 2 === 0 ? app : second;
      statuses.push((await get(target, '/settings', ip)).status);
    }

    expect(statuses).toEqual([200, 200, 200, 429, 429]);
  });

  it('counts an IPv6 client by its /64', async () => {
    const inNetwork = ipv6Network();
    const otherNetwork = ipv6Network();

    await get(app, '/settings', inNetwork(1)).expect(200);
    await get(app, '/settings', inNetwork(2)).expect(200);
    await get(app, '/settings', inNetwork(3)).expect(200);
    await get(app, '/settings', inNetwork(4)).expect(429);
    await get(app, '/settings', otherNetwork(1)).expect(200);
  });

  it('counts search only for a product list with a search text', async () => {
    const searching = await createApp({
      read: { limit: 100, windowSeconds: 60 },
    });
    const ip = ipv4();
    const searchKey = `rate:search:${clientAddressKey(ip)}`;

    await get(searching, '/storefront/products', ip).expect(200);
    await get(searching, '/storefront/products', ip).expect(200);
    expect(await redis.exists(searchKey)).toBe(0);

    await get(searching, '/storefront/products?q=rose', ip).expect(200);
    expect(await redis.exists(searchKey)).toBe(1);
    await get(searching, '/storefront/products?q=rose', ip).expect(429);
    // Other routes of the same address are still read-only.
    await get(searching, '/settings', ip).expect(200);
  });

  it('never limits health probes or payment webhooks, even over every limit', async () => {
    const ip = ipv4();
    for (let i = 0; i < READ.limit; i++) {
      await get(app, '/settings', ip).expect(200);
    }
    await get(app, '/settings', ip).expect(429);

    for (let i = 0; i < 10; i++) {
      await get(app, '/health', ip).expect(200);
      const webhook = await request(app.getHttpServer())
        .post('/payments/webhooks/fake')
        .set('X-Forwarded-For', ip)
        .send({});
      expect(webhook.status).not.toBe(429);
    }
  });

  describe('customer sign-in links', () => {
    it('limits one address sending links to many different emails', async () => {
      const ip = ipv4();

      for (let i = 0; i < 4; i++) {
        await linkFor(app, ip, newEmail()).expect(202);
      }
      const rejected = await linkFor(app, ip, newEmail()).expect(429);

      expect(Number(rejected.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      await linkFor(app, ipv4(), newEmail()).expect(202);
    });

    it('still limits links per email', async () => {
      const email = newEmail();
      // A roomy per-address limit: only the per-email limit can answer 429.
      const roomy = await createApp({
        'link-send': { limit: 100, windowSeconds: 60 },
      });
      const ip = ipv4();

      for (let i = 0; i < 3; i++) {
        await linkFor(roomy, ip, email).expect(202);
      }
      await linkFor(roomy, ip, email).expect(429);
      await linkFor(roomy, ip, newEmail()).expect(202);
    });
  });

  it('counts rejections in rate_limit_rejections_total', async () => {
    const ip = ipv4();
    for (let i = 0; i < READ.limit; i++) {
      await get(app, '/settings', ip).expect(200);
    }
    await get(app, '/settings', ip).expect(429);

    const text = await app.get(Registry).metrics();

    expect(text).toMatch(/rate_limit_rejections_total\{group="read"\} [1-9]/);
  });
});
