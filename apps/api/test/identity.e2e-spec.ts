// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { users } from '../src/identity/identity.schema.js';
import { permissionsOf } from '../src/identity/permissions.js';
import {
  SESSION_ABSOLUTE_TTL_SECONDS,
  SessionStore,
} from '../src/identity/session.store.js';
import { normalizeEmail, UsersService } from '../src/identity/users.service.js';
import { REDIS } from '../src/redis/redis.module.js';

const PASSWORD = 'Correct-Horse-7';
/** Addresses supertest connects from; their failures count per IP. */
const LOOPBACK = ['::1', '127.0.0.1', '::ffff:127.0.0.1'];
const emailKey = (email: string) =>
  `login-fail:email:${createHash('sha256').update(email).digest('hex')}`;

describe('Staff authentication (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let redis: Redis;
  let usersService: UsersService;
  const createdIds: string[] = [];
  const loginEmails = new Set<string>();

  /** A fresh user per test, so limits and sessions never leak between tests. */
  async function createUser(): Promise<{ id: string; email: string }> {
    const email = `e2e-${randomUUID()}@Example.com`;
    const user = await usersService.create({
      email,
      name: 'E2E Florist',
      password: PASSWORD,
      role: 'florist',
    });
    createdIds.push(user.id);
    return { id: user.id, email };
  }

  function login(email: string, password = PASSWORD) {
    loginEmails.add(normalizeEmail(email));
    return request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    redis = app.get(REDIS);
    usersService = app.get(UsersService);
  });

  // All tests come from one address: their wrong passwords together would
  // reach its limit.
  beforeEach(async () => {
    await redis.del(...LOOPBACK.map((ip) => `login-fail:ip:${ip}`));
  });

  afterAll(async () => {
    for (const id of createdIds) await app.get(SessionStore).revokeAll(id);
    if (createdIds.length)
      await db.delete(users).where(inArray(users.id, createdIds));
    // Only this file's limiter keys: other e2e files run in parallel and
    // count their own failures (trust-proxy.e2e-spec.ts).
    await redis.del(
      ...[...loginEmails].map(emailKey),
      ...LOOPBACK.map((ip) => `login-fail:ip:${ip}`),
    );
    await app.close();
  });

  it('rejects requests without a session, except public routes', async () => {
    await request(app.getHttpServer()).get('/auth/me').expect(401);
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', 'Bearer not-a-real-token')
      .expect(401);
    await request(app.getHttpServer()).get('/health').expect(200);
  });

  it('signs in, identifies the user and signs out', async () => {
    const { id, email } = await createUser();

    const loginResponse = await login(email.toUpperCase()).expect(201);
    const { token, expiresAt, user } = loginResponse.body as {
      token: string;
      expiresAt: string;
      user: Record<string, unknown>;
    };
    expect(user).toEqual({
      id,
      email: email.toLowerCase(),
      name: 'E2E Florist',
      role: 'florist',
      permissions: [...permissionsOf('florist')],
      locations: [],
      locale: null,
    });
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200, user);

    await request(app.getHttpServer())
      .post('/auth/logout')
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
  });

  it('answers a wrong password and an unknown email identically', async () => {
    const { email } = await createUser();

    const wrongPassword = await login(email, 'wrong').expect(401);
    const unknownEmail = await login(
      `nobody-${randomUUID()}@example.com`,
    ).expect(401);

    expect(wrongPassword.body).toEqual(unknownEmail.body);
  });

  it('blocks the 6th failed attempt for an email within the window', async () => {
    const { email } = await createUser();
    for (let i = 0; i < 5; i++) await login(email, `wrong-${i}`).expect(401);

    await login(email, 'wrong-6').expect(429);
    await login(email).expect(429); // even the right password, until the window passes
  });

  it('checks only 5 of many simultaneous guesses', async () => {
    const { email } = await createUser();
    const answers = await Promise.all(
      Array.from({ length: 12 }, (_, i) => login(email, `wrong-${i}`)),
    );
    const statuses = answers.map((response) => response.status).sort();
    expect(statuses).toEqual([
      ...Array<number>(5).fill(401),
      ...Array<number>(7).fill(429),
    ]);
  });

  it('gives no session for a password replaced while it was being checked', async () => {
    const { id, email } = await createUser();
    const recordLogin = vi
      .spyOn(usersService, 'recordLogin')
      .mockImplementationOnce(async () => {
        // The change commits after the old password was found right.
        await usersService.setPassword(id, 'Another-Horse-8');
      });
    try {
      await login(email).expect(401);
    } finally {
      recordLogin.mockRestore();
    }
    await login(email, 'Another-Horse-8').expect(201);
  });

  describe('POST /auth/me/password (own password)', () => {
    const NEW_PASSWORD = 'Battery-Staple-9';
    const change = (token: string, body: object) =>
      request(app.getHttpServer())
        .post('/auth/me/password')
        .set('Authorization', `Bearer ${token}`)
        .send(body);
    const me = (token: string) =>
      request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${token}`);
    const signIn = async (email: string) =>
      ((await login(email).expect(201)).body as { token: string }).token;

    it('replaces the password, ends every session and answers a new one', async () => {
      const { id, email } = await createUser();
      const token = await signIn(email);
      const elsewhere = await signIn(email);

      const { body } = await change(token, {
        currentPassword: PASSWORD,
        newPassword: NEW_PASSWORD,
      }).expect(200);

      expect(body).toMatchObject({ user: { id, email: email.toLowerCase() } });
      await me(token).expect(401);
      await me(elsewhere).expect(401);
      await me((body as { token: string }).token).expect(200);
      await login(email).expect(401);
      await login(email, NEW_PASSWORD).expect(201);
    });

    it('refuses a wrong current password and keeps the session', async () => {
      const { email } = await createUser();
      const token = await signIn(email);
      const { body } = await change(token, {
        currentPassword: 'wrong',
        newPassword: NEW_PASSWORD,
      }).expect(403);
      expect(body).toMatchObject({ code: 'wrong_password' });
      await me(token).expect(200);
      await login(email).expect(201);
    });

    it('allows as few guesses as the sign-in, counted together', async () => {
      const { email } = await createUser();
      const token = await signIn(email);
      for (let i = 0; i < 3; i++) await login(email, 'wrong').expect(401);
      const guess = () =>
        change(token, {
          currentPassword: 'wrong',
          newPassword: NEW_PASSWORD,
        });
      await guess().expect(403);
      await guess().expect(403);
      await guess().expect(429);
    });

    it('does not undo a password reset that came first', async () => {
      const { email } = await createUser();
      const user = (await usersService.findByEmail(email))!;
      await usersService.setPassword(user.id, 'Reset-By-Admin-1');
      expect(
        await usersService.replacePassword(user, NEW_PASSWORD),
      ).toBeUndefined();
      await login(email, 'Reset-By-Admin-1').expect(201);
    });

    it('gives no session when a password reset comes right after the change', async () => {
      const { id, email } = await createUser();
      const token = await signIn(email);
      const recordLogin = vi
        .spyOn(usersService, 'recordLogin')
        .mockImplementationOnce(() =>
          usersService.setPassword(id, 'Reset-By-Admin-1'),
        );
      try {
        await change(token, {
          currentPassword: PASSWORD,
          newPassword: NEW_PASSWORD,
        }).expect(401);
      } finally {
        recordLogin.mockRestore();
      }
      await login(email, 'Reset-By-Admin-1').expect(201);
    });

    it('rejects a short password, the same one, and a call without a session', async () => {
      const { email } = await createUser();
      const token = await signIn(email);
      await change(token, {
        currentPassword: PASSWORD,
        newPassword: 'short',
      }).expect(400);
      await change(token, {
        currentPassword: PASSWORD,
        newPassword: PASSWORD,
      }).expect(400);
      await request(app.getHttpServer())
        .post('/auth/me/password')
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(401);
    });
  });

  it('ends every session of a disabled user', async () => {
    const { id, email } = await createUser();
    const first = (await login(email).expect(201)).body as { token: string };
    const second = (await login(email).expect(201)).body as { token: string };

    await usersService.setStatus(id, 'disabled');

    for (const { token } of [first, second]) {
      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
    }
    await login(email).expect(401);
  });

  it('stores only hashes: no token in Redis, no password in the database', async () => {
    const { id, email } = await createUser();
    const { token } = (await login(email).expect(201)).body as {
      token: string;
    };

    const keys = await redis.keys('session:*');
    expect(keys.some((key) => key.includes(token))).toBe(false);
    const [row] = await db.select().from(users).where(eq(users.id, id));
    expect(row.passwordHash).toMatch(/^scrypt\$/);
    expect(row.passwordHash).not.toContain(PASSWORD);
    expect(row.lastLoginAt).toBeInstanceOf(Date);
  });

  it('ends a session after its absolute lifetime even if it was active', async () => {
    const { id } = await createUser();
    const sessions = app.get(SessionStore);
    const { token } = await sessions.create(id);
    expect(await sessions.resolve(token)).toMatchObject({ userId: id });

    // Pretend the session started just over 7 days ago.
    const [hash] = await redis.smembers(`user-sessions:${id}`);
    await redis.hset(
      `session:${hash}`,
      'createdAt',
      String(Date.now() - (SESSION_ABSOLUTE_TTL_SECONDS + 60) * 1000),
    );

    expect(await sessions.resolve(token)).toBeNull();
    expect(await redis.exists(`session:${hash}`)).toBe(0);
  });

  describe('PATCH /auth/me (own UI language)', () => {
    async function signIn(): Promise<{ id: string; token: string }> {
      const { id, email } = await createUser();
      const { token } = (await login(email).expect(201)).body as {
        token: string;
      };
      return { id, token };
    }

    const patch = (token: string, body: unknown) =>
      request(app.getHttpServer())
        .patch('/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .send(body as object);

    it('requires a session', async () => {
      await request(app.getHttpServer())
        .patch('/auth/me')
        .send({ locale: 'uk' })
        .expect(401);
    });

    it('starts with no locale, saves a supported one and returns it from GET', async () => {
      const { id, token } = await signIn();
      const get = () =>
        request(app.getHttpServer())
          .get('/auth/me')
          .set('Authorization', `Bearer ${token}`);
      expect(
        ((await get().expect(200)).body as { locale: unknown }).locale,
      ).toBe(null);

      const response = await patch(token, { locale: 'UK' }).expect(200);
      expect((response.body as { locale: unknown }).locale).toBe('uk');
      expect(
        ((await get().expect(200)).body as { locale: unknown }).locale,
      ).toBe('uk');
      const [row] = await db.select().from(users).where(eq(users.id, id));
      expect(row.locale).toBe('uk');
    });

    it('rejects a locale that is not configured', async () => {
      const { id, token } = await signIn();
      await patch(token, { locale: 'pl' }).expect(400);
      await patch(token, { locale: 'uk-UA' }).expect(400); // no base-language matching
      await patch(token, { locale: 'not a tag' }).expect(400);
      await patch(token, { locale: 42 }).expect(400);
      await patch(token, {}).expect(400);
      const [row] = await db.select().from(users).where(eq(users.id, id));
      expect(row.locale).toBeNull();
    });

    it('clears the locale with null', async () => {
      const { id, token } = await signIn();
      await patch(token, { locale: 'en' }).expect(200);
      const response = await patch(token, { locale: null }).expect(200);
      expect((response.body as { locale: unknown }).locale).toBeNull();
      const [row] = await db.select().from(users).where(eq(users.id, id));
      expect(row.locale).toBeNull();
    });
  });
});
