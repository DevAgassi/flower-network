// Uses the real PostgreSQL and Redis: run `pnpm infra:up`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { taxonomies, taxons } from '../src/catalog/catalog.schema.js';
import {
  contentPages,
  contentRevisions,
  contentTopics,
  holidays,
} from '../src/content/content.schema.js';
import type { StorefrontFooterDto } from '../src/content/content.contract.js';
import type { ReadyHoliday } from '../src/content/ready-holidays.js';
import type {
  HolidayDto,
  HolidayImportDto,
  HolidayListDto,
  StorefrontHolidayListDto,
} from '../src/content/holidays.contract.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { ContentLocales } from '../src/i18n/content-locales.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { SettingsService } from '../src/settings/settings.service.js';

// A country of its own, so the calendar of the database is not touched.
const COUNTRY = vi.hoisted(() => 'ZZ');
vi.mock('../src/content/ready-holidays.js', () => ({
  readyHolidays: (country: string): readonly ReadyHoliday[] =>
    country === COUNTRY
      ? [
          {
            code: 'spring',
            rule: { type: 'fixed', month: 3, day: 8 },
            texts: {
              en: { name: 'Spring', description: 'Tulips' },
              uk: { name: 'Весна', description: 'Тюльпани' },
            },
          },
          {
            code: 'autumn',
            rule: { type: 'weekday', month: 10, weekday: 7, nth: 1 },
            texts: { en: { name: 'Autumn', description: 'Asters' } },
          },
        ]
      : [],
}));

const TAG = `e2e${randomUUID().slice(0, 8)}`;
const MARCH_8 = { type: 'fixed', month: 3, day: 8 };

describe('Holidays (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let locale: string;
  const network = { country: COUNTRY, timeZone: 'Europe/Kyiv' };
  const userIds: string[] = [];
  const tokens = {} as Record<StaffRole, string>;

  const server = () => request(app.getHttpServer());
  const as = (role: StaffRole) => {
    const auth = (r: request.Test) =>
      r.set('Authorization', `Bearer ${tokens[role]}`);
    return {
      get: (url: string) => auth(server().get(url)),
      post: (url: string, body: object = {}) =>
        auth(server().post(url)).send(body),
      patch: (url: string, body: object) =>
        auth(server().patch(url)).send(body),
      delete: (url: string) => auth(server().delete(url)),
    };
  };
  const admin = () => as('admin');
  const add = async (fields: object = {}): Promise<HolidayDto> => {
    const { body } = await admin()
      .post('/content/holidays', { name: 'Day', rule: MARCH_8, ...fields })
      .expect(201);
    return body as HolidayDto;
  };
  const list = async () =>
    (await admin().get('/content/holidays').expect(200)).body as HolidayListDto;
  const shown = async (query = '') =>
    (
      (await server().get(`/storefront/holidays${query}`).expect(200))
        .body as StorefrontHolidayListDto
    ).items;
  const addReady = async () =>
    (await admin().post('/content/holidays/import').expect(200))
      .body as HolidayImportDto;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication<INestApplication<App>>();
    await app.init();
    db = app.get<Database>(DATABASE);
    const settings = app.get(SettingsService);
    const real = await settings.read();
    vi.spyOn(settings, 'read').mockImplementation(() =>
      Promise.resolve({ ...real, ...network }),
    );
    locale = app.get(ContentLocales).locales[0];
    for (const role of ['admin', 'florist'] as const) {
      const user = await app.get(UsersService).create({
        email: `${TAG}-${role}@example.com`,
        name: TAG,
        role,
        password: randomUUID(),
      });
      userIds.push(user.id);
      ({ token: tokens[role] } = await app.get(SessionStore).create(user.id));
    }
  });

  afterEach(async () => {
    network.country = COUNTRY;
    network.timeZone = 'Europe/Kyiv';
    await db.delete(holidays).where(eq(holidays.country, COUNTRY));
  });

  afterAll(async () => {
    const pages = await db
      .select({ id: contentPages.id })
      .from(contentPages)
      .where(like(contentPages.slug, `${TAG}%`));
    const ids = pages.map(({ id }) => id);
    if (ids.length) {
      await db
        .delete(contentRevisions)
        .where(inArray(contentRevisions.pageId, ids));
      await db.delete(contentPages).where(inArray(contentPages.id, ids));
    }
    await db.delete(contentTopics).where(like(contentTopics.slug, `${TAG}%`));
    const trees = await db
      .select({ id: taxonomies.id })
      .from(taxonomies)
      .where(like(taxonomies.slug, `${TAG}%`));
    if (trees.length) {
      const treeIds = trees.map(({ id }) => id);
      await db.delete(taxons).where(inArray(taxons.taxonomyId, treeIds));
      await db.delete(taxonomies).where(inArray(taxonomies.id, treeIds));
    }
    await db.delete(users).where(inArray(users.id, userIds));
    await app.close();
  });

  it('is for staff who manage content', async () => {
    await server().get('/content/holidays').expect(401);
    await as('florist').get('/content/holidays').expect(403);
    await as('florist').post('/content/holidays/import').expect(403);
  });

  it('adds, changes, translates and deletes a holiday', async () => {
    const holiday = await add({ description: ' ', name: ' Spring ' });
    expect(holiday).toMatchObject({
      name: 'Spring',
      description: null,
      shown: true,
      taxonId: null,
      articleId: null,
      translations: {},
    });
    expect(holiday.nextDate).toMatch(/^\d{4}-03-08$/);

    const { body } = await admin()
      .patch(`/content/holidays/${holiday.id}`, {
        rule: { type: 'easter', calendar: 'orthodox', offset: 49 },
        description: 'Greenery',
        translations: { [locale]: { name: 'Own name' } },
      })
      .expect(200);
    expect(body).toMatchObject({
      name: 'Spring',
      description: 'Greenery',
      translations: { [locale]: { name: 'Own name', description: null } },
    });
    expect(await shown(`?locale=${locale}`)).toMatchObject([
      { name: 'Own name', description: 'Greenery' },
    ]);
    expect(await shown()).toMatchObject([{ name: 'Spring' }]);

    await admin().delete(`/content/holidays/${holiday.id}`).expect(204);
    await admin().delete(`/content/holidays/${holiday.id}`).expect(404);
    await admin()
      .patch(`/content/holidays/${holiday.id}`, { shown: false })
      .expect(404);
  });

  it.each([
    ['29 February', { type: 'fixed', month: 2, day: 29 }],
    ['31 April', { type: 'fixed', month: 4, day: 31 }],
    ['a fifth Sunday', { type: 'weekday', month: 5, weekday: 7, nth: 5 }],
    ['a weekday 0', { type: 'weekday', month: 5, weekday: 0, nth: 1 }],
    [
      'a day too far from Easter',
      { type: 'easter', calendar: 'western', offset: 71 },
    ],
    ['a rule of another kind', { type: 'moon' }],
  ])('refuses %s', async (_, rule) => {
    await admin().post('/content/holidays', { name: 'Day', rule }).expect(400);
  });

  it('counts "today" in the time zone of the network', async () => {
    // Pago Pago is always at least one calendar day behind Kiritimati.
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Pacific/Pago_Pago',
    }).format(new Date());
    const [, month, day] = today.split('-').map(Number);
    await add({
      rule: {
        type: 'weekday',
        month,
        weekday: new Date(today).getUTCDay() || 7,
        nth: day <= 28 ? Math.ceil(day / 7) : -1,
      },
    });
    network.timeZone = 'Pacific/Pago_Pago';
    expect(await shown()).toMatchObject([{ date: today }]);
    network.timeZone = 'Pacific/Kiritimati';
    const [{ date }] = await shown();
    expect(date > today).toBe(true);
    expect((await list()).items[0].nextDate).toBe(date);
  });

  it('shows visitors only the shown ones of the country, the nearest first', async () => {
    const day = (month: number) => ({
      rule: { type: 'fixed', month, day: 1 },
      name: `M${month}`,
    });
    for (const month of [9, 2, 6]) await add(day(month));
    const hidden = await add({ ...day(4), shown: false });
    const items = await shown();
    expect(items.map(({ name }) => name).sort()).toEqual(['M2', 'M6', 'M9']);
    const dates = items.map(({ date }) => date);
    expect(dates).toEqual(dates.toSorted());
    expect((await list()).items.map(({ id }) => id)).toContain(hidden.id);

    network.country = 'YY';
    expect(await shown()).toEqual([]);
    expect(await list()).toEqual({ country: 'YY', readyMissing: 0, items: [] });
    expect(await addReady()).toEqual({ added: 0 });
    await admin()
      .patch(`/content/holidays/${hidden.id}`, { shown: true })
      .expect(404);
    await admin().delete(`/content/holidays/${hidden.id}`).expect(404);
  });

  it('is linked in the footer while there is a holiday to show', async () => {
    const sections = async () =>
      (
        (await server().get('/storefront/footer').expect(200))
          .body as StorefrontFooterDto
      ).sections;
    const { id } = await add({ shown: false });
    expect(await sections()).not.toContain('holidays');
    await admin().patch(`/content/holidays/${id}`, { shown: true }).expect(200);
    expect(await sections()).toContain('holidays');
  });

  describe('the ready list', () => {
    it('is added once, also by two at the same moment', async () => {
      expect((await list()).readyMissing).toBe(2);
      const added = await Promise.all([addReady(), addReady(), addReady()]);
      expect(added.reduce((sum, one) => sum + one.added, 0)).toBe(2);
      const { items, readyMissing } = await list();
      expect(readyMissing).toBe(0);
      expect(items).toHaveLength(2);
    });

    it('comes in the languages it has', async () => {
      await addReady();
      const { items } = await list();
      const spring = items.find(({ nextDate }) => nextDate.endsWith('03-08'));
      const names = [
        spring?.name,
        ...Object.values(spring?.translations ?? {}).map(({ name }) => name),
      ];
      const { locales } = app.get(ContentLocales);
      expect(names.includes('Spring')).toBe(
        locales.some((tag) => /^en/i.test(tag)) || !names.includes('Весна'),
      );
      expect(names.includes('Весна')).toBe(
        locales.some((tag) => /^uk/i.test(tag)),
      );
    });

    it('keeps what staff edited or hid, and brings back what they deleted', async () => {
      await addReady();
      const [first, second] = (await list()).items;
      await admin()
        .patch(`/content/holidays/${first.id}`, { name: 'Ours', shown: false })
        .expect(200);
      await admin().delete(`/content/holidays/${second.id}`).expect(204);
      expect(await addReady()).toEqual({ added: 1 });
      const { items } = await list();
      expect(items).toHaveLength(2);
      expect(items.find(({ id }) => id === first.id)).toMatchObject({
        name: 'Ours',
        shown: false,
      });
    });
  });

  describe('links', () => {
    const article = async () => {
      const { body: rubric } = await admin()
        .post('/content/topics', {
          kind: 'rubric',
          slug: `${TAG}-${randomUUID().slice(0, 6)}`,
          name: 'Care',
        })
        .expect(201);
      const { body } = await admin()
        .post('/content/pages', {
          kind: 'article',
          slug: `${TAG}-${randomUUID().slice(0, 6)}`,
          title: 'What to give',
          rubricId: (rubric as { id: string }).id,
        })
        .expect(201);
      return body as { id: string; slug: string };
    };

    it('leads to an article only while it is on the site', async () => {
      const { id, slug } = await article();
      const holiday = await add({ articleId: id });
      expect(await shown()).toMatchObject([{ article: null }]);
      // Published without the photo an article needs: only the read is tested.
      const [page] = await db
        .select()
        .from(contentPages)
        .where(eq(contentPages.id, id));
      await db.insert(contentRevisions).values({
        pageId: id,
        number: 1,
        content: page.draft,
        draftVersion: page.draftVersion,
        publishAt: new Date(Date.now() - 1000),
        publishedBy: userIds[0],
      });
      expect(await shown()).toMatchObject([
        { article: { slug, title: 'What to give' } },
      ]);
      await db
        .update(contentRevisions)
        .set({ withdrawnAt: new Date() })
        .where(eq(contentRevisions.pageId, id));
      expect(await shown()).toMatchObject([{ article: null }]);
      await admin().delete(`/content/pages/${id}`).expect(204);
      expect((await list()).items).toMatchObject([
        { id: holiday.id, articleId: null },
      ]);
    });

    it('leads to a category until it is deleted', async () => {
      const [tree] = await db
        .insert(taxonomies)
        .values({ name: TAG, slug: `${TAG}-tree` })
        .returning();
      const { body: taxon } = await admin()
        .post(`/taxonomies/${tree.id}/taxons`, { name: 'Tulips', slug: TAG })
        .expect(201);
      const { id } = taxon as { id: string };
      await add({ taxonId: id.toUpperCase() });
      expect(await shown()).toMatchObject([{ taxonId: id }]);
      await db
        .update(taxons)
        .set({ deletedAt: new Date() })
        .where(eq(taxons.id, id));
      expect(await shown()).toMatchObject([{ taxonId: null }]);
      expect((await list()).items).toMatchObject([{ taxonId: null }]);
    });

    it('refuses what is not a category or an article', async () => {
      const code = async (fields: object) =>
        (
          (
            await admin()
              .post('/content/holidays', {
                name: 'Day',
                rule: MARCH_8,
                ...fields,
              })
              .expect(400)
          ).body as { code: string }
        ).code;
      expect(await code({ taxonId: randomUUID() })).toBe('unknown_category');
      expect(await code({ articleId: randomUUID() })).toBe('unknown_article');
      const { body: page } = await admin()
        .post('/content/pages', { slug: `${TAG}-page`, title: 'Page' })
        .expect(201);
      expect(await code({ articleId: (page as { id: string }).id })).toBe(
        'unknown_article',
      );
    });
  });
});
