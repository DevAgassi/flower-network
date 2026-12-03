// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { ContentLocales } from '../src/i18n/content-locales.js';
import {
  locationHours,
  locations,
  locationTranslations,
} from '../src/locations/locations.schema.js';

const TAG = `e2e${randomUUID().slice(0, 8)}`;

interface Store {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  phone: string | null;
  hours: { weekday: number; opensAt: string; closesAt: string }[];
}

describe('Storefront locations (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let locale: string;
  const ids: Record<string, string> = {};

  const list = async (query = ''): Promise<Store[]> => {
    const { body } = await request(app.getHttpServer())
      .get(`/storefront/locations${query}`)
      .expect(200);
    return (body as { items: Store[] }).items;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    locale = app.get(ContentLocales).locales[0];

    const make = async (
      key: string,
      kind: 'store' | 'warehouse',
      status: 'active' | 'archived',
    ) => {
      const [row] = await db
        .insert(locations)
        .values({
          name: `${TAG} ${key}`,
          kind,
          status,
          address: `${key} street 1`,
          latitude: 50.45,
          longitude: 30.52,
          phone: key === 'b-store' ? '+380441234567' : null,
        })
        .returning();
      ids[key] = row.id;
    };
    await make('b-store', 'store', 'active');
    await make('a-store', 'store', 'active');
    await make('warehouse', 'warehouse', 'active');
    await make('archived', 'store', 'archived');

    await db.insert(locationHours).values([
      {
        locationId: ids['b-store'],
        weekday: 3,
        opensAt: '10:00',
        closesAt: '18:00',
      },
      {
        locationId: ids['b-store'],
        weekday: 1,
        opensAt: '09:00',
        closesAt: '20:00',
      },
    ]);
    await db.insert(locationTranslations).values({
      locationId: ids['b-store'],
      locale,
      name: `${TAG} translated`,
      address: null,
    });
  });

  afterAll(async () => {
    if (!app) return;
    await db.delete(locations).where(like(locations.name, `${TAG}%`));
    await app.close();
  });

  it('is public and lists active stores by name with ordered hours', async () => {
    const mine = (await list()).filter((s) =>
      Object.values(ids).includes(s.id),
    );
    expect(mine.map((s) => s.id)).toEqual([ids['a-store'], ids['b-store']]);
    const b = mine[1];
    expect(b).toMatchObject({
      address: 'b-store street 1',
      latitude: 50.45,
      longitude: 30.52,
      phone: '+380441234567',
    });
    expect(b.hours).toEqual([
      { weekday: 1, opensAt: '09:00', closesAt: '20:00' },
      { weekday: 3, opensAt: '10:00', closesAt: '18:00' },
    ]);
    expect(mine[0].phone).toBeNull();
    expect(mine[0].hours).toEqual([]);
  });

  it('never lists a warehouse or an archived store', async () => {
    const found = (await list()).map((s) => s.id);
    expect(found).not.toContain(ids.warehouse);
    expect(found).not.toContain(ids.archived);
  });

  it('translates name per field and falls back for the address', async () => {
    const b = (await list(`?locale=${locale}`)).find(
      (s) => s.id === ids['b-store'],
    );
    expect(b?.name).toBe(`${TAG} translated`);
    expect(b?.address).toBe('b-store street 1');
    const base = (await list('?locale=xx')).find(
      (s) => s.id === ids['b-store'],
    );
    expect(base?.name).toBe(`${TAG} b-store`);
  });
});
