// Uses the real PostgreSQL and Redis: run `pnpm infra:up`. The app runs over
// its own database (created here, dropped afterwards): setup is open only
// while there is no owner, which a shared database cannot promise.
import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Redis } from 'ioredis';
import pg from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { loadEnv } from '../src/config/env-files.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import {
  SETUP_CODE_KEY,
  SETUP_CODE_TTL_SECONDS,
  SetupCodeStore,
} from '../src/identity/setup-code.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { REDIS } from '../src/redis/redis.module.js';
import { dropDatabase, prepareDatabase } from '../src/seed/target-database.js';

const DATABASE_NAME = `flower_setup_e2e_${randomUUID().slice(0, 8).replace(/-/g, '')}`;
const PASSWORD = 'Correct-Horse-7';

describe('First-run setup (e2e)', () => {
  const adminUrl = loadEnv().DATABASE_URL;
  let app: INestApplication<App>;
  let db: Database;
  let pool: pg.Pool;
  let redis: Redis;
  let codes: SetupCodeStore;

  const createOwner = (body: object) =>
    request(app.getHttpServer())
      .post('/setup/owner')
      .send({
        email: 'Owner@Example.com',
        name: 'E2E Owner',
        password: PASSWORD,
        ...body,
      });
  const ownerExists = async (): Promise<unknown> =>
    (await request(app.getHttpServer()).get('/setup').expect(200)).body;

  beforeAll(async () => {
    const url = await prepareDatabase(adminUrl, DATABASE_NAME);
    pool = new pg.Pool({ connectionString: url, max: 4 });
    pool.on('error', () => undefined);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DATABASE)
      .useValue(drizzle({ client: pool }) as Database)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    redis = app.get(REDIS);
    codes = app.get(SetupCodeStore);
  }, 120_000);

  afterEach(async () => {
    for (const { id } of await db.select({ id: users.id }).from(users)) {
      await app.get(SessionStore).revokeAll(id);
    }
    await db.delete(users);
    await codes.discard();
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await dropDatabase(adminUrl, DATABASE_NAME);
  }, 60_000);

  it('creates the first owner with the code and signs them in', async () => {
    expect(await ownerExists()).toEqual({ ownerExists: false });
    const code = await codes.issue();

    const { body } = await createOwner({
      code: ` ${code.toUpperCase()} `,
    }).expect(201);

    expect(body.user).toMatchObject({
      email: 'owner@example.com',
      name: 'E2E Owner',
      role: 'owner',
      locations: 'all',
    });
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${body.token}`)
      .expect(200, body.user);
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'owner@example.com', password: PASSWORD })
      .expect(201);
    expect(await ownerExists()).toEqual({ ownerExists: true });
    expect(await redis.exists(SETUP_CODE_KEY)).toBe(0);
  });

  it('keeps only the hash of the code, for a day', async () => {
    const code = await codes.issue();
    expect(await redis.get(SETUP_CODE_KEY)).toBe(
      createHash('sha256').update(code).digest('hex'),
    );
    const ttl = await redis.ttl(SETUP_CODE_KEY);
    expect(ttl).toBeGreaterThan(SETUP_CODE_TTL_SECONDS - 60);
    expect(ttl).toBeLessThanOrEqual(SETUP_CODE_TTL_SECONDS);
  });

  it('refuses a missing, wrong or replaced code', async () => {
    const refused = async (code: string) => {
      const { body } = await createOwner({ code }).expect(403);
      expect(body.code).toBe('setup_code_invalid');
    };
    await refused('0'.repeat(32));
    const old = await codes.issue();
    await refused('0'.repeat(32));
    await codes.issue();
    await refused(old);
    expect(await ownerExists()).toEqual({ ownerExists: false });
  });

  it('creates one owner for simultaneous requests with the right code', async () => {
    const code = await codes.issue();
    const answers = await Promise.all(
      ['a', 'b', 'c'].map((n) =>
        createOwner({ code, email: `${n}@example.com` }),
      ),
    );
    expect(answers.filter((a) => a.status === 201)).toHaveLength(1);
    // A late request may find the code already used instead of the owner.
    for (const { status } of answers.filter((a) => a.status !== 201)) {
      expect([403, 409]).toContain(status);
    }
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it('is closed once an owner exists, even a disabled one or with a code', async () => {
    await app.get(UsersService).create({
      email: 'first@example.com',
      name: 'First',
      password: PASSWORD,
      role: 'owner',
    });
    await db.update(users).set({ status: 'disabled' });
    const { body } = await createOwner({ code: await codes.issue() }).expect(
      409,
    );
    expect(body.code).toBe('already_set_up');
  });

  it('answers email_taken for the email of another staff member and keeps the code', async () => {
    await app.get(UsersService).create({
      email: 'owner@example.com',
      name: 'Admin',
      password: PASSWORD,
      role: 'admin',
    });
    const code = await codes.issue();
    const { body } = await createOwner({ code }).expect(409);
    expect(body.code).toBe('email_taken');
    await createOwner({ code, email: 'boss@example.com' }).expect(201);
  });

  it('refuses a short password and an empty name', async () => {
    const code = await codes.issue();
    await createOwner({ code, password: 'short-pass1' }).expect(400);
    await createOwner({ code, name: '  ' }).expect(400);
  });
});
