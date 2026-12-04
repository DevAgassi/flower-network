// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  products,
  productTaxons,
  productVariants,
  taxonomies,
  taxons,
} from '../src/catalog/catalog.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';
import {
  couponCodes,
  promotionRedemptions,
  promotions,
} from '../src/pricing/pricing.schema.js';

/** Every name, slug and code made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

describe('Promotions: staff API (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let counter = 0;
  const userIds: string[] = [];
  const sessions: Record<string, string> = {};

  const unique = () => `${TAG}-${++counter}`;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) =>
      http().get(url).set('Authorization', `Bearer ${sessions[who]}`),
    post: (url: string, body: object = {}) =>
      http()
        .post(url)
        .set('Authorization', `Bearer ${sessions[who]}`)
        .send(body),
    put: (url: string, body: object) =>
      http()
        .put(url)
        .set('Authorization', `Bearer ${sessions[who]}`)
        .send(body),
    delete: (url: string) =>
      http().delete(url).set('Authorization', `Bearer ${sessions[who]}`),
  });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-promotions-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    sessions[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  /** A valid promotion body; `extra` overrides fields. */
  const input = (extra: object = {}) => ({
    name: `${unique()} promo`,
    active: true,
    rules: [],
    actions: [{ type: 'order_discount', percent: 10 }],
    ...extra,
  });
  const create = (extra: object = {}) =>
    as('owner').post('/promotions', input(extra));

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);

    SHOP = (
      await app.get(LocationsService).create({
        name: `${TAG} shop`,
        kind: 'store',
        address: 'Test street 1',
        latitude: 50.45,
        longitude: 30.52,
        hours: [],
      })
    ).id;
    await staff('owner', 'owner', []);
    await staff('admin', 'admin', []);
    await staff('florist', 'florist', [SHOP]);
  });

  afterAll(async () => {
    if (!app) return;
    const ours = (
      await db
        .select({ id: promotions.id })
        .from(promotions)
        .where(like(promotions.name, `${TAG}%`))
    ).map((p) => p.id);
    if (ours.length) {
      await db
        .delete(promotionRedemptions)
        .where(inArray(promotionRedemptions.promotionId, ours));
      await db
        .delete(couponCodes)
        .where(inArray(couponCodes.promotionId, ours));
      await db.delete(promotions).where(inArray(promotions.id, ours));
    }
    const ourProducts = (
      await db
        .select({ id: products.id })
        .from(products)
        .where(like(products.slug, `${TAG}%`))
    ).map((p) => p.id);
    if (ourProducts.length) {
      await db
        .delete(productTaxons)
        .where(inArray(productTaxons.productId, ourProducts));
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ourProducts));
      await db.delete(products).where(inArray(products.id, ourProducts));
    }
    const ourTaxonomies = (
      await db
        .select({ id: taxonomies.id })
        .from(taxonomies)
        .where(like(taxonomies.slug, `${TAG}%`))
    ).map((t) => t.id);
    if (ourTaxonomies.length) {
      await db.delete(taxons).where(inArray(taxons.taxonomyId, ourTaxonomies));
      await db.delete(taxonomies).where(inArray(taxonomies.id, ourTaxonomies));
    }
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    if (userIds.length)
      await db.delete(users).where(inArray(users.id, userIds));
    if (SHOP) await db.delete(locations).where(inArray(locations.id, [SHOP]));
    await app.close();
  });

  it('creates a promotion with every rule and action type and reads it back', async () => {
    const slug = unique();
    const product = (
      await as('owner')
        .post('/products', { name: slug, slug, sku: slug.toUpperCase() })
        .expect(201)
    ).body.id as string;
    const taxonomy = (
      await as('owner')
        .post('/taxonomies', { name: `Taxonomy ${slug}`, slug })
        .expect(201)
    ).body.id as string;
    const taxon = (
      await as('owner')
        .post(`/taxonomies/${taxonomy}/taxons`, { name: slug, slug })
        .expect(201)
    ).body.id as string;

    const { body } = await create({
      description: 'Everything at once',
      startsAt: '2030-01-01T00:00:00.000Z',
      expiresAt: '2030-02-01T00:00:00.000Z',
      usageLimit: 50,
      rules: [
        { type: 'item_total', minAmount: '1500' },
        { type: 'product', productIds: [product] },
        { type: 'taxon', taxonIds: [taxon] },
        { type: 'location', locationIds: [SHOP] },
      ],
      actions: [
        { type: 'order_discount', amount: '200' },
        { type: 'line_discount', percent: 5 },
        { type: 'free_shipping' },
      ],
    }).expect(201);

    expect(body).toMatchObject({
      id: expect.any(String),
      active: true,
      description: 'Everything at once',
      startsAt: '2030-01-01T00:00:00.000Z',
      expiresAt: '2030-02-01T00:00:00.000Z',
      usageLimit: 50,
      usageCount: 0,
      codeCount: 0,
    });
    expect(body.rules).toEqual(
      expect.arrayContaining([
        { type: 'item_total', minAmount: '1500' },
        { type: 'product', productIds: [product] },
        { type: 'taxon', taxonIds: [taxon] },
        { type: 'location', locationIds: [SHOP] },
      ]),
    );
    expect(body.rules).toHaveLength(4);
    expect(body.actions).toEqual(
      expect.arrayContaining([
        { type: 'order_discount', amount: '200' },
        { type: 'line_discount', percent: 5 },
        { type: 'free_shipping' },
      ]),
    );
    expect(body.actions).toHaveLength(3);

    const read = await as('owner').get(`/promotions/${body.id}`).expect(200);
    expect(read.body).toEqual(body);
    await as('admin').get(`/promotions/${body.id}`).expect(200);
  });

  it('lists promotions newest first with cursor pagination and an active filter', async () => {
    const first = (await create().expect(201)).body;
    const second = (await create().expect(201)).body;
    const off = (await create({ active: false }).expect(201)).body;

    const page1 = await as('owner').get('/promotions?limit=1').expect(200);
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.items[0].id).toBe(off.id);
    expect(page1.body.nextCursor).toEqual(expect.any(String));

    const page2 = await as('owner')
      .get(`/promotions?limit=1&cursor=${page1.body.nextCursor}`)
      .expect(200);
    expect(page2.body.items[0].id).toBe(second.id);

    const active = await as('owner')
      .get('/promotions?active=true&limit=100')
      .expect(200);
    const activeIds = active.body.items.map((p: { id: string }) => p.id);
    expect(activeIds).toEqual(expect.arrayContaining([first.id, second.id]));
    expect(activeIds).not.toContain(off.id);

    const inactive = await as('owner')
      .get('/promotions?active=false&limit=100')
      .expect(200);
    expect(
      inactive.body.items.every((p: { active: boolean }) => !p.active),
    ).toBe(true);
    expect(inactive.body.items.map((p: { id: string }) => p.id)).toContain(
      off.id,
    );
    expect(page1.body.items[0]).toMatchObject({
      name: off.name,
      usageCount: 0,
      codeCount: 0,
    });
  });

  it('refuses promotions to roles without promotions:manage and to anonymous callers', async () => {
    const { body } = await create().expect(201);
    await as('florist').get('/promotions').expect(403);
    await as('florist').post('/promotions', input()).expect(403);
    await as('florist').get(`/promotions/${body.id}`).expect(403);
    await as('florist')
      .post(`/promotions/${body.id}/codes`, {
        code: unique().toUpperCase(),
      })
      .expect(403);
    await http().get('/promotions').expect(401);
    await http().post('/promotions').send(input()).expect(401);
  });

  it('rejects invalid promotions with 400', async () => {
    const bad: [string, object][] = [
      [
        'two actions of one type',
        {
          actions: [
            { type: 'order_discount', percent: 10 },
            { type: 'order_discount', percent: 20 },
          ],
        },
      ],
      ['percent 0', { actions: [{ type: 'order_discount', percent: 0 }] }],
      ['percent 101', { actions: [{ type: 'line_discount', percent: 101 }] }],
      [
        'percent and amount together',
        { actions: [{ type: 'order_discount', percent: 10, amount: '100' }] },
      ],
      ['no actions', { actions: [] }],
      [
        'unknown product',
        { rules: [{ type: 'product', productIds: [randomUUID()] }] },
      ],
      [
        'unknown taxon',
        { rules: [{ type: 'taxon', taxonIds: [randomUUID()] }] },
      ],
      [
        'unknown location',
        { rules: [{ type: 'location', locationIds: [randomUUID()] }] },
      ],
      [
        'startsAt equal to expiresAt',
        {
          startsAt: '2030-01-01T00:00:00.000Z',
          expiresAt: '2030-01-01T00:00:00.000Z',
        },
      ],
      [
        'startsAt after expiresAt',
        {
          startsAt: '2030-02-01T00:00:00.000Z',
          expiresAt: '2030-01-01T00:00:00.000Z',
        },
      ],
    ];
    for (const [name, extra] of bad) {
      const res = await create(extra);
      expect(res.status, name).toBe(400);
    }
  });

  it('replaces rules and actions as a whole on PUT', async () => {
    const { body } = await create({
      rules: [{ type: 'item_total', minAmount: '1000' }],
      actions: [{ type: 'order_discount', percent: 10 }],
    }).expect(201);

    const updated = await as('owner')
      .put(
        `/promotions/${body.id}`,
        input({
          name: body.name,
          active: false,
          usageLimit: 3,
          rules: [{ type: 'location', locationIds: [SHOP] }],
          actions: [{ type: 'free_shipping' }],
        }),
      )
      .expect(200);
    expect(updated.body).toMatchObject({
      id: body.id,
      active: false,
      usageLimit: 3,
      rules: [{ type: 'location', locationIds: [SHOP] }],
      actions: [{ type: 'free_shipping' }],
    });
    const read = await as('owner').get(`/promotions/${body.id}`).expect(200);
    expect(read.body.rules).toEqual([
      { type: 'location', locationIds: [SHOP] },
    ]);
    expect(read.body.actions).toEqual([{ type: 'free_shipping' }]);

    await as('owner').put(`/promotions/${randomUUID()}`, input()).expect(404);
    await as('owner')
      .put(`/promotions/${body.id}`, input({ actions: [] }))
      .expect(400);
    await as('florist').put(`/promotions/${body.id}`, input()).expect(403);
  });

  describe('codes', () => {
    let promotionId: string;
    beforeAll(async () => {
      promotionId = (await create().expect(201)).body.id;
    });

    it('normalizes a single code and refuses a duplicate with COUPON_CODE_TAKEN', async () => {
      const code = unique().toUpperCase();
      const { body } = await as('owner')
        .post(`/promotions/${promotionId}/codes`, {
          code: ` ${code.toLowerCase()} `,
          usageLimit: 2,
        })
        .expect(201);
      expect(body.codes).toEqual([
        {
          id: expect.any(String),
          code,
          usageLimit: 2,
          usageCount: 0,
          createdAt: expect.any(String),
        },
      ]);

      const dup = await as('owner')
        .post(`/promotions/${promotionId}/codes`, { code })
        .expect(409);
      expect(dup.body.code).toBe('COUPON_CODE_TAKEN');

      // The code is global: another promotion cannot take it either.
      const other = (await create().expect(201)).body.id;
      const clash = await as('owner')
        .post(`/promotions/${other}/codes`, { code: code.toLowerCase() })
        .expect(409);
      expect(clash.body.code).toBe('COUPON_CODE_TAKEN');

      const detail = await as('owner')
        .get(`/promotions/${promotionId}`)
        .expect(200);
      expect(detail.body.codeCount).toBeGreaterThanOrEqual(1);

      const list = await as('owner')
        .get(`/promotions/${promotionId}/codes`)
        .expect(200);
      expect(list.body.items.map((c: { code: string }) => c.code)).toContain(
        code,
      );
    });

    it('creates a batch of unique random codes with the prefix', async () => {
      const { body } = await as('owner')
        .post(`/promotions/${promotionId}/codes`, {
          batch: { count: 20, prefix: 'VIP' },
        })
        .expect(201);
      const codes = body.codes.map((c: { code: string }) => c.code);
      expect(codes).toHaveLength(20);
      expect(new Set(codes).size).toBe(20);
      for (const code of codes) expect(code).toMatch(/^VIP[A-Z0-9]{10}$/);
    });

    it('validates code requests', async () => {
      const url = `/promotions/${promotionId}/codes`;
      await as('owner').post(url, {}).expect(400);
      await as('owner')
        .post(url, { code: 'ABCDE', batch: { count: 2 } })
        .expect(400);
      await as('owner').post(url, { code: 'a b' }).expect(400);
      await as('owner')
        .post(url, { batch: { count: 1001 } })
        .expect(400);
      await as('owner')
        .post(`/promotions/${randomUUID()}/codes`, { code: 'ABCDE' })
        .expect(404);
    });

    it('deletes a code that was never redeemed', async () => {
      const created = await as('owner')
        .post(`/promotions/${promotionId}/codes`, {
          code: unique().toUpperCase(),
        })
        .expect(201);
      const id = created.body.codes[0].id;
      await as('owner')
        .delete(`/promotions/${promotionId}/codes/${id}`)
        .expect(204);
      await as('owner')
        .delete(`/promotions/${promotionId}/codes/${id}`)
        .expect(404);
      await as('florist')
        .delete(`/promotions/${promotionId}/codes/${id}`)
        .expect(403);
    });
  });
});
