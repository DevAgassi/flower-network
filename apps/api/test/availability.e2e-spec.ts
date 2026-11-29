// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like, or } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  products,
  productVariants,
  variantComponents,
} from '../src/catalog/catalog.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { locationStocks } from '../src/inventory/inventory.schema.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';

/** Every slug, SKU and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

interface Variant {
  id: string;
  productId: string;
}

interface AvailabilityBody {
  items: {
    variantId: string;
    locations: { locationId: string; availableQty: number }[];
  }[];
}

describe('Availability (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP_A: string;
  let SHOP_B: string;
  let WAREHOUSE: string;
  let ARCHIVED_SHOP: string;
  let ownerId: string;
  let ownerToken: string;
  let counter = 0;

  const unique = () => `${TAG}-${++counter}`;
  const owner = {
    post: (url: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send(body),
    patch: (url: string, body: object) =>
      request(app.getHttpServer())
        .patch(url)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send(body),
    put: (url: string, body: object) =>
      request(app.getHttpServer())
        .put(url)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send(body),
    delete: (url: string) =>
      request(app.getHttpServer())
        .delete(url)
        .set('Authorization', `Bearer ${ownerToken}`),
  };
  const get = (url: string) => request(app.getHttpServer()).get(url);
  const ask = (ids: string[], extra = '') =>
    get(`/availability?variantIds=${ids.join(',')}${extra}`);

  /** A product with its master variant; `publish` makes the product active. */
  const newVariant = async (publish = true): Promise<Variant> => {
    const id = unique();
    const { body } = await owner
      .post('/products', { name: `Flower ${id}`, slug: id, sku: id })
      .expect(201);
    if (publish) {
      await owner
        .patch(`/products/${body.id}`, { status: 'active' })
        .expect(200);
    }
    return { id: body.variants[0].id as string, productId: body.id as string };
  };

  const setStock = async (
    variantId: string,
    locationId: string,
    physicalQty: number,
    reservedQty = 0,
  ) => {
    await db
      .insert(locationStocks)
      .values({ variantId, locationId, physicalQty, reservedQty });
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);

    const directory = app.get(LocationsService);
    const place = (suffix: string, kind: 'store' | 'warehouse') =>
      directory.create({
        name: `${TAG} ${suffix}`,
        kind,
        address: 'Test street 1',
        latitude: 50.45,
        longitude: 30.52,
        hours: [],
      });
    [SHOP_A, SHOP_B, WAREHOUSE, ARCHIVED_SHOP] = (
      await Promise.all([
        place('A', 'store'),
        place('B', 'store'),
        place('warehouse', 'warehouse'),
        place('archived', 'store'),
      ])
    ).map((l) => l.id);
    await directory.update(ARCHIVED_SHOP, { status: 'archived' });

    const user = await app.get(UsersService).create({
      email: `e2e-av-owner-${randomUUID()}@example.com`,
      name: 'E2E owner',
      password: randomUUID(),
      role: 'owner',
      locationIds: [],
    });
    ownerId = user.id;
    ownerToken = (await app.get(SessionStore).create(user.id)).token;
  });

  afterAll(async () => {
    if (!app) return;
    // A failed beforeAll leaves some ids unset; clean up what exists.
    const locationIds = [SHOP_A, SHOP_B, WAREHOUSE, ARCHIVED_SHOP].filter(
      Boolean,
    );
    if (locationIds.length) {
      await db
        .delete(locationStocks)
        .where(inArray(locationStocks.locationId, locationIds));
    }
    if (ownerId) {
      await app.get(SessionStore).revokeAll(ownerId);
      await db.delete(users).where(eq(users.id, ownerId));
    }
    if (locationIds.length) {
      await db.delete(locations).where(inArray(locations.id, locationIds));
    }
    const ours = await db
      .select({ id: products.id })
      .from(products)
      .where(like(products.slug, `${TAG}%`));
    if (ours.length) {
      const ids = ours.map((p) => p.id);
      const variantIds = (
        await db
          .select({ id: productVariants.id })
          .from(productVariants)
          .where(inArray(productVariants.productId, ids))
      ).map((v) => v.id);
      if (variantIds.length) {
        await db
          .delete(variantComponents)
          .where(
            or(
              inArray(variantComponents.kitVariantId, variantIds),
              inArray(variantComponents.componentVariantId, variantIds),
            ),
          );
        await db
          .delete(locationStocks)
          .where(inArray(locationStocks.variantId, variantIds));
      }
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ids));
      await db.delete(products).where(inArray(products.id, ids));
    }
    await app.close();
  });

  it('works without a session and shows physical minus reserved per active store, ordered by id', async () => {
    const v = await newVariant();
    await setStock(v.id, SHOP_A, 7, 2);
    await setStock(v.id, SHOP_B, 3);
    const { body } = await ask([v.id]).expect(200);
    const expected = [
      { locationId: SHOP_A, availableQty: 5 },
      { locationId: SHOP_B, availableQty: 3 },
    ].sort((a, b) => a.locationId.localeCompare(b.locationId));
    expect((body as AvailabilityBody).items).toEqual([
      { variantId: v.id, locations: expected },
    ]);
  });

  it('leaves out stores with nothing, reserved above physical, warehouses and archived stores', async () => {
    const v = await newVariant();
    await setStock(v.id, SHOP_A, 2, 5);
    await setStock(v.id, SHOP_B, 0);
    await setStock(v.id, WAREHOUSE, 50);
    await setStock(v.id, ARCHIVED_SHOP, 50);
    const { body } = await ask([v.id]).expect(200);
    expect(body).toEqual({ items: [{ variantId: v.id, locations: [] }] });
  });

  it('computes a made_to_order kit from components, ignoring its own stock', async () => {
    const rose = await newVariant();
    const wrap = await newVariant();
    const kit = await newVariant();
    await owner
      .put(`/products/${kit.productId}/variants/${kit.id}/composition`, {
        kitType: 'made_to_order',
        components: [
          { variantId: rose.id, qty: 3 },
          { variantId: wrap.id, qty: 1 },
        ],
      })
      .expect(200);
    await setStock(rose.id, SHOP_A, 10, 1); // 9 / 3 = 3
    await setStock(wrap.id, SHOP_A, 4);
    await setStock(rose.id, SHOP_B, 30); // no wrap: absent
    await setStock(kit.id, SHOP_B, 99); // leftover own stock is ignored
    const { body } = await ask([kit.id]).expect(200);
    expect((body as AvailabilityBody).items).toEqual([
      {
        variantId: kit.id,
        locations: [{ locationId: SHOP_A, availableQty: 3 }],
      },
    ]);
  });

  it('omits unknown, draft and deleted variants silently, keeps request order and collapses duplicates', async () => {
    const a = await newVariant();
    const b = await newVariant();
    const draft = await newVariant(false);
    const gone = await newVariant();
    for (const v of [a, b, draft, gone]) await setStock(v.id, SHOP_A, 1);
    await owner.delete(`/products/${gone.productId}`).expect(204);
    const { body } = await ask([
      b.id,
      randomUUID(),
      draft.id,
      gone.id,
      a.id,
      b.id.toUpperCase(),
    ]).expect(200);
    // An uppercase duplicate is the same id.
    expect((body as AvailabilityBody).items.map((i) => i.variantId)).toEqual([
      b.id,
      a.id,
    ]);
  });

  it('narrows to one store with locationId; a visible variant available nowhere has no locations', async () => {
    const v = await newVariant();
    await setStock(v.id, SHOP_A, 4);
    const other = await newVariant();
    const { body } = await ask(
      [v.id, other.id],
      `&locationId=${SHOP_A}`,
    ).expect(200);
    expect(body).toEqual({
      items: [
        {
          variantId: v.id,
          locations: [{ locationId: SHOP_A, availableQty: 4 }],
        },
        { variantId: other.id, locations: [] },
      ],
    });
    const { body: empty } = await ask([v.id], `&locationId=${SHOP_B}`).expect(
      200,
    );
    expect(empty).toEqual({ items: [{ variantId: v.id, locations: [] }] });
  });

  it('answers 404 for an unknown, warehouse or archived locationId', async () => {
    const v = await newVariant();
    for (const id of [randomUUID(), WAREHOUSE, ARCHIVED_SHOP]) {
      await ask([v.id], `&locationId=${id}`).expect(404);
    }
  });

  it('answers 400 for no ids, more than 50, a non-uuid or a bad locationId', async () => {
    const ids = Array.from({ length: 51 }, () => randomUUID());
    await get('/availability').expect(400);
    await get('/availability?variantIds=').expect(400);
    await ask(ids).expect(400);
    await ask(['nope']).expect(400);
    await ask([randomUUID()], '&locationId=nope').expect(400);
    await ask(ids.slice(0, 50)).expect(200);
  });
});
