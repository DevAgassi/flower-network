// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { inArray } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  CAPTCHA_PROVIDER,
  type CaptchaProvider,
} from '../src/captcha/captcha-provider.js';
import {
  MAX_LINKS_PER_EMAIL,
  sendEmailKey,
} from '../src/customers/customer-auth-limiter.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { notifications } from '../src/notifications/notifications.schema.js';
import { REDIS } from '../src/redis/redis.module.js';

const TAG = `e2ecap${randomUUID().slice(0, 8)}`;

describe('Captcha on customer sign-in (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let redis: Redis;
  let counter = 0;
  const emails: string[] = [];

  /** A token passes once, like the real service; `down` is an outage. */
  const issued = new Set<string>();
  const provider: CaptchaProvider = {
    name: 'turnstile',
    siteKey: 'e2e-site-key',
    verify: async (token) => {
      if (token === 'down') throw new Error('Turnstile is unreachable: test');
      return issued.delete(token) ? 'passed' : 'rejected';
    },
  };
  const newToken = () => {
    const token = `token-${++counter}`;
    issued.add(token);
    return token;
  };
  const newEmail = () => {
    const email = `${TAG}-${++counter}@example.com`;
    emails.push(email);
    return email;
  };

  const http = () => request(app.getHttpServer());
  const link = (body: object) => http().post('/customer-auth/link').send(body);
  const mailsTo = async (email: string) =>
    (
      await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(inArray(notifications.recipient, [email]))
    ).length;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CAPTCHA_PROVIDER)
      .useValue(provider)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    redis = app.get(REDIS);
  });

  afterAll(async () => {
    if (emails.length) {
      await db
        .delete(notifications)
        .where(inArray(notifications.recipient, emails));
      await redis.del(...emails.map(sendEmailKey));
    }
    await app.close();
  });

  it('tells the form which widget to show', async () => {
    const res = await http().get('/customer-auth/options').expect(200);
    expect(res.body.captcha).toEqual({
      provider: 'turnstile',
      siteKey: 'e2e-site-key',
    });
  });

  it('sends the link for a valid token, once per token', async () => {
    const email = newEmail();
    const captchaToken = newToken();
    await link({ email, captchaToken }).expect(202);
    expect(await mailsTo(email)).toBe(1);

    await link({ email, captchaToken }).expect(403);
    expect(await mailsTo(email)).toBe(1);
  });

  it('refuses a missing or wrong token before the per-email limit', async () => {
    const email = newEmail();
    for (let i = 0; i <= MAX_LINKS_PER_EMAIL; i++) {
      await link({ email }).expect(403);
      await link({ email, captchaToken: 'wrong' }).expect(403);
    }
    expect(await mailsTo(email)).toBe(0);
    // None of them used up the owner's share.
    await link({ email, captchaToken: newToken() }).expect(202);
  });

  it('does not spend the token on a request that is refused anyway', async () => {
    const captchaToken = newToken();
    const email = newEmail();
    await link({ email, locale: 'xx', captchaToken }).expect(400);
    await link({ email, captchaToken }).expect(202);
  });

  it('refuses a malformed token as a validation error', async () => {
    await link({ email: newEmail(), captchaToken: 'a b' }).expect(400);
    await link({
      email: newEmail(),
      captchaToken: 'a'.repeat(2049),
    }).expect(400);
  });

  it('keeps sending while the service is down, under the per-email limit', async () => {
    const email = newEmail();
    for (let i = 0; i < MAX_LINKS_PER_EMAIL; i++) {
      await link({ email, captchaToken: 'down' }).expect(202);
    }
    await link({ email, captchaToken: 'down' }).expect(429);
    // Without a token there is nothing to excuse.
    await link({ email: newEmail() }).expect(403);
  });
});
