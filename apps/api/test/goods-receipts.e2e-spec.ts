// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { products, productVariants } from '../src/catalog/catalog.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import {
  locationStocks,
  stockBatchConsumptions,
  stockBatches,
  stockMovements,
} from '../src/inventory/inventory.schema.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';
import {
  goodsReceiptItems,
  goodsReceipts,
  suppliers,
} from '../src/procurement/procurement.schema.js';

/** Every slug, SKU, supplier and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

interface ItemBody {
  id: string;
  variantId: string;
  sku: string;
  productName: string;
  qty: number;
  unitCost: string;
  lineTotal: string;
  movementId: string | null;
}

interface ReceiptBody {
  id: string;
  number: string;
  status: string;
  locationId: string;
  supplier: { id: string; name: string };
  supplierDocument: string | null;
  receivedAt: string | null;
  note: string | null;
  totalCost: string;
  createdBy: string;
  postedBy: string | null;
  postedAt: string | null;
  cancelledAt: string | null;
  items: ItemBody[];
  [key: string]: unknown;
}

interface Page {
  items: { id: string; itemCount: number; [key: string]: unknown }[];
  nextCursor: string | null;
}

describe('Goods receipts (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP_A: string;
  let SHOP_B: string;
  let ARCHIVED_SHOP: string;
  let SUPPLIER: { id: string; name: string };
  let ARCHIVED_SUPPLIER: string;
  const userIds: string[] = [];
  /** Locations made inside a test; `afterAll` removes them with the rest. */
  const extraLocationIds: string[] = [];
  const tokens = {} as Record<string, string>;
  let counter = 0;

  const unique = () => `${TAG}-${++counter}`;
  const as = (who: string) => ({
    get: (url: string) =>
      request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${tokens[who]}`)
        .send(body),
    patch: (url: string, body: object) =>
      request(app.getHttpServer())
        .patch(url)
        .set('Authorization', `Bearer ${tokens[who]}`)
        .send(body),
    delete: (url: string) =>
      request(app.getHttpServer())
        .delete(url)
        .set('Authorization', `Bearer ${tokens[who]}`),
  });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-gr-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    tokens[who] = (await app.get(SessionStore).create(user.id)).token;
    return user.id;
  };

  const newSupplier = async (label: string) => {
    const { body } = await as('owner')
      .post('/suppliers', {
        name: `${TAG} ${label}`,
        taxId: Array.from({ length: 8 }, () => randomInt(10)).join(''),
      })
      .expect(201);
    return { id: body.id as string, name: body.name as string };
  };

  /** A product with its master variant. */
  const newVariant = async () => {
    const id = unique();
    const { body } = await as('owner')
      .post('/products', {
        name: `Rose ${id}`,
        slug: id,
        sku: id.toUpperCase(),
      })
      .expect(201);
    return {
      id: body.variants[0].id as string,
      productId: body.id as string,
      sku: id.toUpperCase(),
      name: `Rose ${id}`,
    };
  };

  const item = (variantId: string, qty = 10, unitCost = '1500') => ({
    variantId,
    qty,
    unitCost,
  });
  const draftBody = (items: object[], extra: object = {}) => ({
    supplierId: SUPPLIER.id,
    locationId: SHOP_A,
    items,
    ...extra,
  });
  const draft = async (
    items: object[],
    extra: object = {},
  ): Promise<ReceiptBody> =>
    (
      await as('owner')
        .post('/goods-receipts', draftBody(items, extra))
        .expect(201)
    ).body as ReceiptBody;
  const read = async (id: string): Promise<ReceiptBody> =>
    (await as('admin').get(`/goods-receipts/${id}`).expect(200))
      .body as ReceiptBody;

  const stock = async (variantId: string, locationId = SHOP_A) => {
    const [row] = await db
      .select()
      .from(locationStocks)
      .where(eq(locationStocks.variantId, variantId));
    return row?.locationId === locationId ? row.physicalQty : undefined;
  };
  const movementsOf = (variantId: string) =>
    db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.variantId, variantId));
  const batchesOf = (variantId: string) =>
    db.select().from(stockBatches).where(eq(stockBatches.variantId, variantId));

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);

    const directory = app.get(LocationsService);
    const shop = (suffix: string) =>
      directory.create({
        name: `${TAG} ${suffix}`,
        kind: 'store',
        address: 'Test street 1',
        latitude: 50.45,
        longitude: 30.52,
        hours: [],
      });
    [SHOP_A, SHOP_B, ARCHIVED_SHOP] = (
      await Promise.all([shop('A'), shop('B'), shop('archived')])
    ).map((l) => l.id);
    await directory.update(ARCHIVED_SHOP, { status: 'archived' });

    await staff('owner', 'owner', []);
    await staff('admin', 'admin', []);
    await staff('florist', 'florist', [SHOP_A]);
    await staff('courier', 'courier', [SHOP_A]);
    SUPPLIER = await newSupplier('supplier');
    ARCHIVED_SUPPLIER = (await newSupplier('archived supplier')).id;
    await as('owner')
      .patch(`/suppliers/${ARCHIVED_SUPPLIER}`, { status: 'archived' })
      .expect(200);
  });

  afterAll(async () => {
    const locationIds = [SHOP_A, SHOP_B, ARCHIVED_SHOP, ...extraLocationIds];
    const supplierRows = await db
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(like(suppliers.name, `${TAG}%`));
    const supplierIds = supplierRows.map((s) => s.id);
    if (supplierIds.length) {
      const receiptIds = (
        await db
          .select({ id: goodsReceipts.id })
          .from(goodsReceipts)
          .where(inArray(goodsReceipts.supplierId, supplierIds))
      ).map((r) => r.id);
      if (receiptIds.length) {
        await db
          .delete(goodsReceiptItems)
          .where(inArray(goodsReceiptItems.receiptId, receiptIds));
        await db
          .delete(goodsReceipts)
          .where(inArray(goodsReceipts.id, receiptIds));
      }
    }
    const batchIds = (
      await db
        .select({ id: stockBatches.id })
        .from(stockBatches)
        .where(inArray(stockBatches.locationId, locationIds))
    ).map((b) => b.id);
    if (batchIds.length) {
      await db
        .delete(stockBatchConsumptions)
        .where(inArray(stockBatchConsumptions.batchId, batchIds));
    }
    await db
      .delete(stockBatches)
      .where(inArray(stockBatches.locationId, locationIds));
    await db
      .delete(stockMovements)
      .where(inArray(stockMovements.locationId, locationIds));
    await db
      .delete(locationStocks)
      .where(inArray(locationStocks.locationId, locationIds));
    if (supplierIds.length) {
      await db.delete(suppliers).where(inArray(suppliers.id, supplierIds));
    }
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    await db.delete(users).where(inArray(users.id, userIds));
    await db.delete(locations).where(inArray(locations.id, locationIds));
    const ours = await db
      .select({ id: products.id })
      .from(products)
      .where(like(products.slug, `${TAG}%`));
    if (ours.length) {
      const ids = ours.map((p) => p.id);
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ids));
      await db.delete(products).where(inArray(products.id, ids));
    }
    await app.close();
  });

  it('drafts, changes and posts: movements, stock and batches follow', async () => {
    const [a, b] = [await newVariant(), await newVariant()];
    const created = await draft([item(a.id, 4, '1000')], {
      supplierDocument: 'INV-1',
    });
    expect(created).toMatchObject({
      status: 'draft',
      locationId: SHOP_A,
      supplier: SUPPLIER,
      supplierDocument: 'INV-1',
      receivedAt: null,
      totalCost: '4000',
      postedBy: null,
      postedAt: null,
    });
    expect(created.number).toMatch(/^GR-\d+$/);
    expect(created.items[0]).toMatchObject({
      sku: a.sku,
      productName: a.name,
      qty: 4,
      unitCost: '1000',
      lineTotal: '4000',
      movementId: null,
    });
    expect(await movementsOf(a.id)).toHaveLength(0);

    const arrived = new Date(Date.now() - 3_600_000).toISOString();
    const changed = (
      await as('owner')
        .patch(`/goods-receipts/${created.id}`, {
          items: [item(a.id, 10, '1500'), item(b.id, 5, '200')],
          receivedAt: arrived,
          note: 'Tuesday delivery',
          supplierDocument: null,
        })
        .expect(200)
    ).body as ReceiptBody;
    expect(changed).toMatchObject({
      note: 'Tuesday delivery',
      supplierDocument: null,
      receivedAt: arrived,
      totalCost: '16000',
    });
    expect(changed.items.map((i) => i.sku)).toEqual([a.sku, b.sku]);

    const posted = (
      await as('owner').post(`/goods-receipts/${created.id}/post`).expect(200)
    ).body as ReceiptBody;
    expect(posted.status).toBe('posted');
    expect(posted.postedAt).not.toBeNull();
    expect(posted.postedBy).toBe(created.createdBy);
    expect(posted.items.every((i) => i.movementId)).toBe(true);

    for (const [variant, qty, cost] of [
      [a, 10, 1500n],
      [b, 5, 200n],
    ] as const) {
      const movements = await movementsOf(variant.id);
      expect(movements).toHaveLength(1);
      expect(movements[0]).toMatchObject({
        type: 'receipt',
        qty,
        qtyAfter: qty,
        sourceType: 'goods_receipt',
        sourceId: created.id,
        locationId: SHOP_A,
        userId: posted.postedBy,
      });
      expect(await stock(variant.id)).toBe(qty);
      const batches = await batchesOf(variant.id);
      expect(batches).toHaveLength(1);
      expect(batches[0]).toMatchObject({
        qtyReceived: qty,
        qtyRemaining: qty,
        unitCost: cost,
        movementId: movements[0].id,
      });
      expect(batches[0].receivedAt.toISOString()).toBe(arrived);
      expect(
        posted.items.find((i) => i.variantId === variant.id)?.movementId,
      ).toBe(movements[0].id);
    }
    expect(await read(created.id)).toMatchObject({ status: 'posted' });
  });

  it('fills receivedAt with now when the draft has none', async () => {
    const v = await newVariant();
    const before = Date.now();
    const created = await draft([item(v.id)]);
    const posted = (
      await as('owner').post(`/goods-receipts/${created.id}/post`).expect(200)
    ).body as ReceiptBody;
    expect(
      new Date(posted.receivedAt as string).getTime(),
    ).toBeGreaterThanOrEqual(before);
    const [batch] = await batchesOf(v.id);
    expect(batch.receivedAt.toISOString()).toBe(posted.receivedAt);
  });

  it('posts once: a repeat and parallel requests write the movements once', async () => {
    const v = await newVariant();
    const created = await draft([item(v.id, 7)]);

    const results = await Promise.all([
      as('owner').post(`/goods-receipts/${created.id}/post`),
      as('admin').post(`/goods-receipts/${created.id}/post`),
      as('owner').post(`/goods-receipts/${created.id}/post`),
    ]);
    for (const res of results) {
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('posted');
    }
    expect(new Set(results.map((r) => r.body.postedAt)).size).toBe(1);
    expect(await movementsOf(v.id)).toHaveLength(1);
    expect(await batchesOf(v.id)).toHaveLength(1);
    expect(await stock(v.id)).toBe(7);

    const again = await as('owner')
      .post(`/goods-receipts/${created.id}/post`)
      .expect(200);
    expect(again.body).toEqual(results[0].body);
    expect(await movementsOf(v.id)).toHaveLength(1);
  });

  it('keeps a posted receipt final and a cancelled one dead (409)', async () => {
    const v = await newVariant();
    const posted = await draft([item(v.id)]);
    await as('owner').post(`/goods-receipts/${posted.id}/post`).expect(200);
    await as('owner')
      .patch(`/goods-receipts/${posted.id}`, { note: 'late' })
      .expect(409);
    await as('owner').post(`/goods-receipts/${posted.id}/cancel`).expect(409);
    expect((await read(posted.id)).note).toBeNull();

    const cancelled = await draft([item(v.id)]);
    const res = await as('owner')
      .post(`/goods-receipts/${cancelled.id}/cancel`)
      .expect(200);
    expect(res.body.status).toBe('cancelled');
    expect(res.body.cancelledAt).not.toBeNull();
    await as('owner').post(`/goods-receipts/${cancelled.id}/post`).expect(409);
    await as('owner')
      .patch(`/goods-receipts/${cancelled.id}`, { note: 'x' })
      .expect(409);
    // Cancelling again changes nothing.
    await as('owner')
      .post(`/goods-receipts/${cancelled.id}/cancel`)
      .expect(200);
    expect(await movementsOf(v.id)).toHaveLength(1);
  });

  it('answers 404 for an unknown receipt', async () => {
    const id = randomUUID();
    await as('owner').get(`/goods-receipts/${id}`).expect(404);
    await as('owner').patch(`/goods-receipts/${id}`, { note: 'x' }).expect(404);
    await as('owner').post(`/goods-receipts/${id}/post`).expect(404);
    await as('owner').post(`/goods-receipts/${id}/cancel`).expect(404);
  });

  describe('refuses with 400', () => {
    it('invalid data at create', async () => {
      const v = await newVariant();
      const post = (body: object) =>
        as('owner').post('/goods-receipts', body).expect(400);
      await post(draftBody([item(v.id)], { supplierId: ARCHIVED_SUPPLIER }));
      await post(draftBody([item(v.id)], { supplierId: randomUUID() }));
      await post(draftBody([item(v.id)], { locationId: ARCHIVED_SHOP }));
      await post(draftBody([item(randomUUID())]));
      await post(draftBody([item(v.id), item(v.id, 2)]));
      await post(
        draftBody([item(v.id)], {
          receivedAt: new Date(Date.now() + 86_400_000).toISOString(),
        }),
      );
      await post(draftBody([item(v.id, 1, '-1')]));
      await post(draftBody([item(v.id, 1, '10000000001')]));
      await post(draftBody([item(v.id, 0)]));
      await post(draftBody([]));
    });

    it('a deleted variant and the master of a product with options', async () => {
      const deleted = await newVariant();
      await as('owner').delete(`/products/${deleted.productId}`).expect(204);
      await as('owner')
        .post('/goods-receipts', draftBody([item(deleted.id)]))
        .expect(400);

      const withOptions = await newVariant();
      const { body: option } = await as('owner')
        .post(`/products/${withOptions.productId}/variants`, {
          sku: `${unique()}-50`,
          position: 1,
        })
        .expect(201);
      const refused = await as('owner')
        .post('/goods-receipts', draftBody([item(withOptions.id)]))
        .expect(400);
      expect(refused.body.message).toContain(withOptions.id);
      await as('owner')
        .post('/goods-receipts', draftBody([item(option.id)]))
        .expect(201);
    });

    it('a change that makes a draft invalid', async () => {
      const v = await newVariant();
      const created = await draft([item(v.id)]);
      const patch = (body: object) =>
        as('owner').patch(`/goods-receipts/${created.id}`, body).expect(400);
      await patch({ supplierId: ARCHIVED_SUPPLIER });
      await patch({ locationId: ARCHIVED_SHOP });
      await patch({
        receivedAt: new Date(Date.now() + 86_400_000).toISOString(),
      });
      await patch({ items: [item(v.id, 1, '-5')] });
      await patch({ items: [item(v.id), item(v.id)] });
      expect(await read(created.id)).toMatchObject({ totalCost: '15000' });
    });

    it('at posting when the data became invalid after the draft was saved', async () => {
      const post = async (id: string) => {
        await as('owner').post(`/goods-receipts/${id}/post`).expect(400);
        expect((await read(id)).status).toBe('draft');
      };

      // Archived supplier.
      const supplier = await newSupplier(`soon archived ${unique()}`);
      const v1 = await newVariant();
      const r1 = await draft([item(v1.id)], { supplierId: supplier.id });
      await as('owner')
        .patch(`/suppliers/${supplier.id}`, { status: 'archived' })
        .expect(200);
      await post(r1.id);

      // Archived location.
      const shop = await app.get(LocationsService).create({
        name: `${TAG} soon archived`,
        kind: 'store',
        address: 'Test street 2',
        latitude: 50.45,
        longitude: 30.52,
        hours: [],
      });
      extraLocationIds.push(shop.id);
      const v2 = await newVariant();
      const r2 = await draft([item(v2.id)], { locationId: shop.id });
      await app.get(LocationsService).update(shop.id, { status: 'archived' });
      await post(r2.id);

      // Deleted product.
      const v3 = await newVariant();
      const r3 = await draft([item(v3.id)]);
      await as('owner').delete(`/products/${v3.productId}`).expect(204);
      await post(r3.id);

      // Master that lost its sellability: the product got an option variant.
      const v4 = await newVariant();
      const r4 = await draft([item(v4.id)]);
      await as('owner')
        .post(`/products/${v4.productId}/variants`, {
          sku: `${unique()}-60`,
          position: 1,
        })
        .expect(201);
      await post(r4.id);

      for (const v of [v1, v2, v3, v4]) {
        expect(await movementsOf(v.id)).toHaveLength(0);
      }
    });
  });

  it('denies florist and courier (403) and anonymous (401)', async () => {
    const v = await newVariant();
    const created = await draft([item(v.id)]);
    for (const who of ['florist', 'courier']) {
      await as(who).get('/goods-receipts').expect(403);
      await as(who).get(`/goods-receipts/${created.id}`).expect(403);
      await as(who)
        .post('/goods-receipts', draftBody([item(v.id)]))
        .expect(403);
      await as(who)
        .patch(`/goods-receipts/${created.id}`, { note: 'x' })
        .expect(403);
      await as(who).post(`/goods-receipts/${created.id}/post`).expect(403);
      await as(who).post(`/goods-receipts/${created.id}/cancel`).expect(403);
    }
    const anon = request(app.getHttpServer());
    await anon.get('/goods-receipts').expect(401);
    await anon.get(`/goods-receipts/${created.id}`).expect(401);
    await anon
      .post('/goods-receipts')
      .send(draftBody([item(v.id)]))
      .expect(401);
    await anon.post(`/goods-receipts/${created.id}/post`).expect(401);
  });

  it('filters the list and paginates by cursor', async () => {
    const other = await newSupplier(`other ${unique()}`);
    const v = await newVariant();
    const first = await draft([item(v.id)]);
    const second = await draft([item(v.id), item((await newVariant()).id)], {
      locationId: SHOP_B,
      supplierId: other.id,
    });
    const third = await draft([item(v.id)]);
    await as('owner').post(`/goods-receipts/${third.id}/cancel`).expect(200);
    const mine = [first.id, second.id, third.id];

    const list = async (query: string) =>
      (await as('admin').get(`/goods-receipts?${query}`).expect(200))
        .body as Page;
    const ids = (page: Page) =>
      page.items.map((r) => r.id).filter((id) => mine.includes(id));

    expect(ids(await list('limit=200'))).toEqual([
      third.id,
      second.id,
      first.id,
    ]);
    expect(ids(await list(`locationId=${SHOP_B}&limit=200`))).toEqual([
      second.id,
    ]);
    expect(ids(await list(`supplierId=${other.id}`))).toEqual([second.id]);
    expect(
      ids(await list(`supplierId=${SUPPLIER.id}&status=cancelled&limit=200`)),
    ).toEqual([third.id]);
    expect(
      ids(await list(`status=draft&supplierId=${SUPPLIER.id}&limit=200`)),
    ).toEqual([first.id]);

    const summary = (await list(`supplierId=${other.id}`)).items[0];
    expect(summary).toMatchObject({
      id: second.id,
      itemCount: 2,
      totalCost: '30000',
      supplier: { id: other.id, name: other.name },
    });
    expect(summary).not.toHaveProperty('items');

    const page1 = await list(`supplierId=${SUPPLIER.id}&limit=1`);
    expect(page1.items.map((r) => r.id)).toEqual([third.id]);
    expect(page1.nextCursor).toBe(third.id);
    const page2 = await list(
      `supplierId=${SUPPLIER.id}&limit=1&cursor=${page1.nextCursor}`,
    );
    expect(page2.items.map((r) => r.id)).toEqual([first.id]);
    await as('admin').get('/goods-receipts?status=bogus').expect(400);
    await as('admin').get('/goods-receipts?limit=0').expect(400);
  });

  it('keeps totals exact above 2^53', async () => {
    const [a, b] = [await newVariant(), await newVariant()];
    const created = await draft([
      item(a.id, 1_000_000, '10000000000'),
      item(b.id, 3, '9999999999'),
    ]);
    // 10^16 + 3 * 9_999_999_999
    expect(created.totalCost).toBe('10000029999999997');
    expect(created.items.map((i) => i.lineTotal)).toEqual([
      '10000000000000000',
      '29999999997',
    ]);
    const [row] = await db
      .select()
      .from(goodsReceipts)
      .where(eq(goodsReceipts.id, created.id));
    expect(row.totalCost).toBe(10_000_029_999_999_997n);

    const posted = (
      await as('owner').post(`/goods-receipts/${created.id}/post`).expect(200)
    ).body as ReceiptBody;
    expect(posted.totalCost).toBe('10000029999999997');
    expect((await batchesOf(a.id))[0].unitCost).toBe(10_000_000_000n);
    expect(await stock(a.id)).toBe(1_000_000);
  });
});
