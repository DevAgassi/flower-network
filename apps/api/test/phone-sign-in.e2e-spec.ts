// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomInt } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { desc, eq, inArray } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  CAPTCHA_PROVIDER,
  type CaptchaProvider,
} from '../src/captcha/captcha-provider.js';
import {
  MAX_LINKS_PER_PHONE,
  PHONE_TOTAL_KEY,
  sendPhoneKey,
} from '../src/customers/customer-auth-limiter.js';
import { linkKey, LINK_TTL_SECONDS } from '../src/customers/customer-links.js';
import { CustomerSessionStore } from '../src/customers/customer-session.store.js';
import { customers } from '../src/customers/customers.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import {
  type AddressKind,
  NOTIFICATION_CHANNEL_LIST,
  type NotificationChannel,
} from '../src/notifications/notification-channel.js';
import { notifications } from '../src/notifications/notifications.schema.js';
import { REDIS } from '../src/redis/redis.module.js';

/** A channel that accepts everything and sends nothing. */
const silent = (name: string, address: AddressKind): NotificationChannel => ({
  name,
  address,
  send: async () => {},
});

describe('Customer sign-in by phone (e2e)', () => {
  let app: INestApplication<App>;
  let emailOnly: INestApplication<App>;
  let db: Database;
  let redis: Redis;
  let counter = 0;
  const phones = new Set<string>();
  const customerIds = new Set<string>();

  /** A token passes once, like the real service. */
  const issued = new Set<string>();
  const captcha: CaptchaProvider = {
    name: 'turnstile',
    siteKey: 'e2e-site-key',
    verify: async (token) => (issued.delete(token) ? 'passed' : 'rejected'),
  };
  const newToken = () => {
    const token = `token-${++counter}`;
    issued.add(token);
    return token;
  };

  /** The seven own digits of a new mobile number of this run. */
  const newDigits = () => {
    const digits = String(randomInt(0, 10_000_000)).padStart(7, '0');
    phones.add(`+38067${digits}`);
    return digits;
  };

  const http = () => request(app.getHttpServer());
  const phoneLink = (phone: string, extra: object = {}) =>
    http()
      .post('/customer-auth/phone-link')
      .send({ phone, captchaToken: newToken(), ...extra });

  const messagesTo = (phone: string) =>
    db
      .select()
      .from(notifications)
      .where(eq(notifications.recipient, phone))
      .orderBy(desc(notifications.id));
  const newestLink = async (phone: string) => {
    const [row] = await messagesTo(phone);
    expect(row?.template).toBe('customer.sign_in_link');
    const { url } = row!.variables as { url: string };
    return { url, token: url.split('#')[1]!, channel: row!.channel };
  };
  const verify = async (token: string) => {
    const { body } = await http()
      .post('/customer-auth/verify')
      .send({ token })
      .expect(201);
    customerIds.add(body.customer.id);
    return body;
  };

  const createApp = async (channels: NotificationChannel[]) => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CAPTCHA_PROVIDER)
      .useValue(captcha)
      .overrideProvider(NOTIFICATION_CHANNEL_LIST)
      .useValue(channels)
      .compile();
    const created = moduleRef.createNestApplication<INestApplication<App>>();
    await created.init();
    return created;
  };

  beforeAll(async () => {
    app = await createApp([silent('email', 'email'), silent('viber', 'phone')]);
    emailOnly = await createApp([silent('email', 'email')]);
    db = app.get(DATABASE);
    redis = app.get(REDIS);
    // Only this file sends phone links; a run before must not use up the hour.
    await redis.del(PHONE_TOTAL_KEY);
  });

  afterAll(async () => {
    if (!app) return;
    for (const id of customerIds) {
      await app.get(CustomerSessionStore).revokeAll(id);
    }
    const ours = [...phones];
    if (ours.length) {
      await db
        .delete(notifications)
        .where(inArray(notifications.recipient, ours));
      await db.delete(customers).where(inArray(customers.verifiedPhone, ours));
      await redis.del(...ours.map(sendPhoneKey));
    }
    await redis.del(PHONE_TOTAL_KEY);
    await emailOnly?.close();
    await app.close();
  });

  it('offers the phone only when a channel reaches it', async () => {
    const both = await http().get('/customer-auth/options').expect(200);
    expect(both.body).toEqual({
      methods: ['email', 'phone'],
      captcha: { provider: 'turnstile', siteKey: 'e2e-site-key' },
    });

    const server = emailOnly.getHttpServer();
    const one = await request(server).get('/customer-auth/options').expect(200);
    expect(one.body.methods).toEqual(['email']);
    const captchaToken = newToken();
    await request(server)
      .post('/customer-auth/phone-link')
      .send({ phone: '067 123 45 67', captchaToken })
      .expect(409);
    expect(issued.has(captchaToken)).toBe(true);
  });

  it('signs in to one account however the number is typed', async () => {
    const digits = newDigits();
    const phone = `+38067${digits}`;
    await phoneLink(`067 ${digits.slice(0, 3)}-${digits.slice(3)}`, {
      locale: 'uk',
      returnTo: '/uk/checkout',
    }).expect(202);

    const link = await newestLink(phone);
    expect(link.channel).toBe('viber');
    // Short: a message is billed by its length.
    expect(new URL(link.url).pathname).toBe('/uk/s');
    const first = await verify(link.token);
    expect(first.returnTo).toBe('/uk/checkout');
    expect(first.customer).toMatchObject({
      email: null,
      verifiedPhone: phone,
      phone,
    });
    await http()
      .post('/customer-auth/verify')
      .send({ token: link.token })
      .expect(401);

    await phoneLink(`+380 (67) ${digits}`).expect(202);
    const second = await verify((await newestLink(phone)).token);
    expect(second.customer.id).toBe(first.customer.id);

    const me = await http()
      .get('/customers/me')
      .set('X-Customer-Token', second.token)
      .expect(200);
    expect(me.body.verifiedPhone).toBe(phone);
  });

  it('never finds an account by the phone of a profile', async () => {
    const phone = `+38067${newDigits()}`;
    const other = `+38067${newDigits()}`;
    await phoneLink(other).expect(202);
    const stranger = await verify((await newestLink(other)).token);
    await http()
      .patch('/customers/me')
      .set('X-Customer-Token', stranger.token)
      .send({ phone })
      .expect(200);

    await phoneLink(phone).expect(202);
    const owner = await verify((await newestLink(phone)).token);
    expect(owner.customer.id).not.toBe(stranger.customer.id);
    // The login of the stranger did not change with the profile.
    const me = await http()
      .get('/customers/me')
      .set('X-Customer-Token', stranger.token)
      .expect(200);
    expect(me.body).toMatchObject({ phone, verifiedPhone: other });
  });

  it.each([
    ['a landline', '044 123 45 67'],
    ['a foreign number', '+48 512 345 678'],
    ['no phone at all', 'call me'],
  ])('refuses %s and spends no captcha token', async (_what, phone) => {
    const captchaToken = newToken();
    await phoneLink(phone, { captchaToken }).expect(400);
    expect(issued.has(captchaToken)).toBe(true);
  });

  it('checks the captcha before it counts and sends', async () => {
    const phone = `+38067${newDigits()}`;
    await phoneLink(phone, { captchaToken: undefined }).expect(403);
    await phoneLink(phone, { captchaToken: 'wrong' }).expect(403);
    expect(await redis.exists(sendPhoneKey(phone))).toBe(0);
    expect(await messagesTo(phone)).toHaveLength(0);
  });

  it('stops after 5 links, and the last one outlives the limit', async () => {
    const phone = `+38067${newDigits()}`;
    for (let i = 0; i < MAX_LINKS_PER_PHONE; i++) {
      await phoneLink(phone).expect(202);
    }
    const { token } = await newestLink(phone);
    const spent = await redis.get(PHONE_TOTAL_KEY);
    await phoneLink(phone).expect(429);
    expect(await messagesTo(phone)).toHaveLength(MAX_LINKS_PER_PHONE);
    // A refused number costs the network limit nothing.
    expect(await redis.get(PHONE_TOTAL_KEY)).toBe(spent);

    const linkTtl = await redis.pttl(linkKey(token));
    expect(linkTtl).toBeGreaterThan(LINK_TTL_SECONDS * 1000);
    // A moment passed between the two calls; the link was rounded up.
    const limitTtl = await redis.pttl(sendPhoneKey(phone));
    expect(linkTtl).toBeGreaterThanOrEqual(limitTtl - 1000);
    await verify(token);
  });

  it('pauses for the whole network over the hourly limit, but not for emails', async () => {
    const phone = `+38067${newDigits()}`;
    await redis.set(PHONE_TOTAL_KEY, 1_000_000, 'EX', 60);
    try {
      await phoneLink(phone).expect(429);
      expect(await messagesTo(phone)).toHaveLength(0);
      // The number keeps its share.
      expect(await redis.exists(sendPhoneKey(phone))).toBe(0);
      const options = await http().get('/customer-auth/options').expect(200);
      expect(options.body.methods).toContain('email');
    } finally {
      await redis.del(PHONE_TOTAL_KEY);
    }
    await phoneLink(phone).expect(202);
  });
});
