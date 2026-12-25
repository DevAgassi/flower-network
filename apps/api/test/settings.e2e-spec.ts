// Uses the real PostgreSQL and Redis: run `pnpm infra:up`. The app runs over
// its own database (created here, dropped afterwards): the currency lock
// depends on whether any money exists, which a shared database cannot promise.
import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { loadEnv } from '../src/config/env-files.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { LocationsService } from '../src/locations/locations.service.js';
import { dropDatabase, prepareDatabase } from '../src/seed/target-database.js';

const DATABASE_NAME = `flower_settings_e2e_${randomUUID().slice(0, 8).replace(/-/g, '')}`;

interface SettingsBody {
  currency: string;
  country: string;
  timeZone: string;
  defaultLocale: string | null;
  cashRoundingStep: number | null;
  posDiscountLimitPercent: number;
  configuredAt: string | null;
  currencyLocked: boolean;
}

describe('Network settings (e2e)', () => {
  const adminUrl = loadEnv().DATABASE_URL;
  let app: INestApplication<App>;
  let pool: pg.Pool;
  const tokens = {} as Record<'owner' | 'admin', string>;

  const as = (role: 'owner' | 'admin') => ({
    post: (url: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${tokens[role]}`)
        .send(body),
    patch: (url: string, body: object) =>
      request(app.getHttpServer())
        .patch(url)
        .set('Authorization', `Bearer ${tokens[role]}`)
        .send(body),
  });
  const publicRead = async (): Promise<SettingsBody> =>
    (await request(app.getHttpServer()).get('/settings').expect(200))
      .body as SettingsBody;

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

    for (const role of ['owner', 'admin'] as const) {
      const user = await app.get(UsersService).create({
        email: `e2e-settings-${role}-${randomUUID()}@example.com`,
        name: `E2E ${role}`,
        password: randomUUID(),
        role,
      });
      tokens[role] = (await app.get(SessionStore).create(user.id)).token;
    }
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await dropDatabase(adminUrl, DATABASE_NAME);
  }, 60_000);

  it('serves the defaults without a session', async () => {
    expect(await publicRead()).toEqual({
      currency: 'UAH',
      country: 'UA',
      timeZone: 'Europe/Kyiv',
      defaultLocale: null,
      cashRoundingStep: null,
      posDiscountLimitPercent: 10,
      configuredAt: null,
      currencyLocked: false,
    });
  });

  it('refuses PATCH without a session and for an admin', async () => {
    await request(app.getHttpServer())
      .patch('/settings')
      .send({ country: 'GB' })
      .expect(401);
    await as('admin').patch('/settings', { country: 'GB' }).expect(403);
  });

  it('lets the owner change everything while no money exists', async () => {
    const { body } = await as('owner')
      .patch('/settings', {
        currency: 'GBP',
        country: 'GB',
        timeZone: 'Europe/London',
        defaultLocale: 'en',
      })
      .expect(200);
    const settings = body as SettingsBody;
    expect(settings).toMatchObject({
      currency: 'GBP',
      country: 'GB',
      timeZone: 'Europe/London',
      defaultLocale: 'en',
      currencyLocked: false,
    });
    expect(settings.configuredAt).not.toBeNull();
    expect(await publicRead()).toEqual(settings);
  });

  it('keeps configuredAt after later changes and clears the locale with null', async () => {
    const before = await publicRead();
    const { body } = await as('owner')
      .patch('/settings', { defaultLocale: null })
      .expect(200);
    expect(body).toMatchObject({
      defaultLocale: null,
      configuredAt: before.configuredAt,
    });
  });

  it('checks the cash rounding step against the currency', async () => {
    // GBP is the currency here (set above): 50 divides 100 minor units.
    const { body } = await as('owner')
      .patch('/settings', { cashRoundingStep: 50 })
      .expect(200);
    expect(body).toMatchObject({ currency: 'GBP', cashRoundingStep: 50 });
    expect(await publicRead()).toMatchObject({ cashRoundingStep: 50 });

    // Not a divisor of one major unit, or not above 1.
    for (const step of [30, 1, 0, -50, 150, 1.5]) {
      await as('owner')
        .patch('/settings', { cashRoundingStep: step })
        .expect(400);
    }
    expect(await publicRead()).toMatchObject({ cashRoundingStep: 50 });

    // A currency change that leaves the stored step invalid is refused.
    await as('owner').patch('/settings', { currency: 'JPY' }).expect(400);
    expect(await publicRead()).toMatchObject({
      currency: 'GBP',
      cashRoundingStep: 50,
    });
    // A currency without minor units takes no step; clearing it in the same request works.
    await as('owner')
      .patch('/settings', { currency: 'JPY', cashRoundingStep: null })
      .expect(200);
    await as('owner').patch('/settings', { cashRoundingStep: 50 }).expect(400);
    const restored = await as('owner')
      .patch('/settings', { currency: 'GBP' })
      .expect(200);
    expect(restored.body).toMatchObject({
      currency: 'GBP',
      cashRoundingStep: null,
    });
  });

  it('validates the body', async () => {
    for (const bad of [
      {},
      { currency: 'gbp' },
      { currency: 'ZZZ' },
      { country: 'ZZ' },
      { timeZone: 'Mars/Base' },
      { defaultLocale: 'xx' },
    ]) {
      await as('owner').patch('/settings', bad).expect(400);
    }
  });

  it('locks the currency while a selling price exists', async () => {
    const product = (
      await as('owner')
        .post('/products', {
          name: 'Settings e2e priced rose',
          slug: 'settings-e2e-priced-rose',
          sku: 'SETTINGS-E2E-PRICED',
          price: '1500',
        })
        .expect(201)
    ).body as { id: string; variants: { id: string }[] };

    const locked = await as('owner')
      .patch('/settings', { currency: 'EUR' })
      .expect(409);
    expect(locked.body).toMatchObject({ code: 'currency_locked' });
    expect(await publicRead()).toMatchObject({ currencyLocked: true });

    // Removing the only price releases the lock.
    await as('owner')
      .patch(`/products/${product.id}/variants/${product.variants[0].id}`, {
        price: null,
      })
      .expect(200);
    expect(await publicRead()).toMatchObject({ currencyLocked: false });
    await as('owner').patch('/settings', { currency: 'EUR' }).expect(200);
  });

  it('locks the currency after a goods receipt, other fields still change', async () => {
    await as('owner').patch('/settings', { currency: 'UAH' }).expect(200);

    const location = await app.get(LocationsService).create({
      name: 'Settings e2e shop',
      kind: 'store',
      address: 'Test street 1',
      latitude: 50.45,
      longitude: 30.52,
      hours: [],
    });
    const supplier = (
      await as('owner')
        .post('/suppliers', {
          name: 'Settings e2e supplier',
          taxId: Array.from({ length: 8 }, () => randomInt(10)).join(''),
        })
        .expect(201)
    ).body as { id: string };
    const product = (
      await as('owner')
        .post('/products', {
          name: 'Settings e2e rose',
          slug: 'settings-e2e-rose',
          sku: 'SETTINGS-E2E-ROSE',
        })
        .expect(201)
    ).body as { variants: { id: string }[] };
    const receipt = (
      await as('owner')
        .post('/goods-receipts', {
          supplierId: supplier.id,
          locationId: location.id,
          items: [
            { variantId: product.variants[0].id, qty: 5, unitCost: '1500' },
          ],
        })
        .expect(201)
    ).body as { id: string };

    // A draft receipt already holds amounts.
    const locked = await as('owner')
      .patch('/settings', { currency: 'EUR' })
      .expect(409);
    expect(locked.body).toMatchObject({
      statusCode: 409,
      code: 'currency_locked',
    });
    await as('owner').post(`/goods-receipts/${receipt.id}/post`).expect(200);

    await as('owner').patch('/settings', { currency: 'EUR' }).expect(409);
    // The same currency is not a change.
    await as('owner').patch('/settings', { currency: 'UAH' }).expect(200);
    const { body } = await as('owner')
      .patch('/settings', { country: 'PL', timeZone: 'Europe/Warsaw' })
      .expect(200);
    expect(body).toMatchObject({
      currency: 'UAH',
      country: 'PL',
      timeZone: 'Europe/Warsaw',
      currencyLocked: true,
    });
  });
});
