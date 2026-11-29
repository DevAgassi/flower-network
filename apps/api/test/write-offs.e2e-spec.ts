// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, like } from 'drizzle-orm';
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
  writeOffItems,
  writeOffs,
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

const OLD = '2026-01-01T00:00:00.000Z';
const FRESH = '2026-06-01T00:00:00.000Z';

interface ItemBody {
  id: string;
  variantId: string;
  sku: string;
  productName: string;
  qty: number;
  reason: string;
  batchId: string | null;
  movementId: string | null;
  cost: string | null;
  batches: {
    batchId: string;
    qty: number;
    receivedAt: string;
    unitCost: string | null;
  }[];
}

interface WriteOffBody {
  id: string;
  number: string;
  status: string;
  locationId: string;
  note: string | null;
  totalCost: string | null;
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

describe('Write-offs (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP_A: string;
  let SHOP_B: string;
  let ARCHIVED_SHOP: string;
  let SUPPLIER: string;
  const userIds: string[] = [];
  const extraLocationIds: string[] = [];
  const tokens = {} as Record<string, string>;
  let counter = 0;

  const unique = () => `${TAG}-${++counter}`;
  const withToken = (who: string | null) => (r: request.Test) =>
    who ? r.set('Authorization', `Bearer ${tokens[who]}`) : r;
  const as = (who: string | null) => ({
    get: (url: string) => withToken(who)(request(app.getHttpServer()).get(url)),
    post: (url: string, body: object = {}) =>
      withToken(who)(request(app.getHttpServer()).post(url).send(body)),
    patch: (url: string, body: object) =>
      withToken(who)(request(app.getHttpServer()).patch(url).send(body)),
    delete: (url: string) =>
      withToken(who)(request(app.getHttpServer()).delete(url)),
  });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-wo-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    tokens[who] = (await app.get(SessionStore).create(user.id)).token;
    return user.id;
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

  /** Puts pieces on the shelf through a posted goods receipt; returns the batch id. */
  const stockUp = async (
    variantId: string,
    qty: number,
    unitCost: string,
    receivedAt = OLD,
    locationId = SHOP_A,
  ): Promise<string> => {
    const { body: drafted } = await as('owner')
      .post('/goods-receipts', {
        supplierId: SUPPLIER,
        locationId,
        receivedAt,
        items: [{ variantId, qty, unitCost }],
      })
      .expect(201);
    const { body } = await as('owner')
      .post(`/goods-receipts/${drafted.id}/post`)
      .expect(200);
    const [batch] = await db
      .select()
      .from(stockBatches)
      .where(eq(stockBatches.movementId, body.items[0].movementId));
    return batch.id;
  };

  const line = (variantId: string, qty: number, extra: object = {}) => ({
    variantId,
    qty,
    reason: 'wilted',
    ...extra,
  });
  const draft = async (
    items: object[],
    extra: object = {},
    who = 'owner',
  ): Promise<WriteOffBody> =>
    (
      await as(who)
        .post('/write-offs', { locationId: SHOP_A, items, ...extra })
        .expect(201)
    ).body as WriteOffBody;
  const read = async (id: string): Promise<WriteOffBody> =>
    (await as('admin').get(`/write-offs/${id}`).expect(200))
      .body as WriteOffBody;

  const physical = async (variantId: string, locationId = SHOP_A) => {
    const [row] = await db
      .select()
      .from(locationStocks)
      .where(
        and(
          eq(locationStocks.variantId, variantId),
          eq(locationStocks.locationId, locationId),
        ),
      );
    return row?.physicalQty;
  };
  const remaining = async (batchId: string) =>
    (
      await db
        .select({ q: stockBatches.qtyRemaining })
        .from(stockBatches)
        .where(eq(stockBatches.id, batchId))
    )[0].q;
  const writeOffMovements = (variantId: string) =>
    db
      .select()
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.variantId, variantId),
          eq(stockMovements.type, 'write_off'),
        ),
      );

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
    const { body } = await as('owner')
      .post('/suppliers', {
        name: `${TAG} supplier`,
        taxId: Array.from({ length: 8 }, () => randomInt(10)).join(''),
      })
      .expect(201);
    SUPPLIER = body.id as string;
  });

  afterAll(async () => {
    const locationIds = [SHOP_A, SHOP_B, ARCHIVED_SHOP, ...extraLocationIds];
    const writeOffIds = (
      await db
        .select({ id: writeOffs.id })
        .from(writeOffs)
        .where(inArray(writeOffs.locationId, locationIds))
    ).map((w) => w.id);
    if (writeOffIds.length) {
      await db
        .delete(writeOffItems)
        .where(inArray(writeOffItems.writeOffId, writeOffIds));
      await db.delete(writeOffs).where(inArray(writeOffs.id, writeOffIds));
    }
    const receiptIds = (
      await db
        .select({ id: goodsReceipts.id })
        .from(goodsReceipts)
        .where(inArray(goodsReceipts.supplierId, [SUPPLIER]))
    ).map((r) => r.id);
    if (receiptIds.length) {
      await db
        .delete(goodsReceiptItems)
        .where(inArray(goodsReceiptItems.receiptId, receiptIds));
      await db
        .delete(goodsReceipts)
        .where(inArray(goodsReceipts.id, receiptIds));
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
    await db.delete(suppliers).where(like(suppliers.name, `${TAG}%`));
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

  it('drafts, changes and posts: FIFO movements, stock, cost and totals follow', async () => {
    const v = await newVariant();
    const [old, fresh] = [
      await stockUp(v.id, 3, '100', OLD),
      await stockUp(v.id, 10, '300', FRESH),
    ];
    const other = await newVariant();
    await stockUp(other.id, 5, '50');

    const created = await draft([line(v.id, 1)], { note: 'evening' });
    expect(created).toMatchObject({
      status: 'draft',
      locationId: SHOP_A,
      note: 'evening',
      totalCost: null,
      postedBy: null,
      postedAt: null,
    });
    expect(created.number).toMatch(/^WO-\d+$/);
    expect(created.items[0]).toMatchObject({
      sku: v.sku,
      productName: v.name,
      reason: 'wilted',
      batchId: null,
      movementId: null,
      cost: null,
      batches: [],
    });
    expect(await writeOffMovements(v.id)).toHaveLength(0);

    const changed = (
      await as('owner')
        .patch(`/write-offs/${created.id}`, {
          items: [
            line(v.id, 5),
            line(v.id, 2, { reason: 'damaged' }),
            line(other.id, 2, { reason: 'lost' }),
          ],
        })
        .expect(200)
    ).body as WriteOffBody;
    expect(changed.items.map((i) => i.qty)).toEqual([5, 2, 2]);

    const posted = (
      await as('owner').post(`/write-offs/${created.id}/post`).expect(200)
    ).body as WriteOffBody;
    expect(posted.status).toBe('posted');
    expect(posted.postedAt).not.toBeNull();
    expect(posted.postedBy).toBe(posted.createdBy);
    // Line 1: 3 x 100 (old) + 2 x 300 (fresh); line 2: 2 x 300; line 3: 2 x 50.
    expect(posted.items.map((i) => i.cost)).toEqual(['900', '600', '100']);
    expect(posted.totalCost).toBe('1600');
    expect(posted.items[0].batches).toEqual([
      expect.objectContaining({ batchId: old, qty: 3, unitCost: '100' }),
      expect.objectContaining({ batchId: fresh, qty: 2, unitCost: '300' }),
    ]);
    expect(posted.items.every((i) => i.movementId)).toBe(true);

    expect(await physical(v.id)).toBe(6);
    expect(await physical(other.id)).toBe(3);
    expect(await remaining(old)).toBe(0);
    expect(await remaining(fresh)).toBe(6);
    const movements = await writeOffMovements(v.id);
    expect(movements).toHaveLength(2);
    for (const m of movements) {
      expect(m).toMatchObject({
        sourceType: 'write_off',
        sourceId: created.id,
        userId: posted.postedBy,
      });
    }
    expect(
      movements
        .map((m) => `${m.qty}/${m.reason}`)
        .sort((x, y) => x.localeCompare(y)),
    ).toEqual(['-2/damaged', '-5/wilted']);
  });

  it('takes a pinned line from its batch although older batches are open', async () => {
    const v = await newVariant();
    const old = await stockUp(v.id, 4, '100', OLD);
    const fresh = await stockUp(v.id, 6, '300', FRESH);

    const wo = await draft([line(v.id, 2, { batchId: fresh })]);
    const posted = (
      await as('owner').post(`/write-offs/${wo.id}/post`).expect(200)
    ).body as WriteOffBody;
    expect(posted.items[0]).toMatchObject({ batchId: fresh, cost: '600' });
    expect(posted.items[0].batches).toHaveLength(1);
    expect(posted.items[0].batches[0]).toMatchObject({
      batchId: fresh,
      qty: 2,
    });
    expect(await remaining(old)).toBe(4);
    expect(await remaining(fresh)).toBe(4);
  });

  it('serves a pinned and a FIFO line of one variant, pinned lines first', async () => {
    const v = await newVariant();
    const old = await stockUp(v.id, 4, '100', OLD);
    const fresh = await stockUp(v.id, 6, '300', FRESH);

    // The FIFO line is listed first, but the pinned line goes to the ledger
    // first: it takes 4 of the fresh batch, so FIFO gets 4 old + 2 fresh.
    const wo = await draft([
      line(v.id, 6),
      line(v.id, 4, { batchId: fresh, reason: 'damaged' }),
    ]);
    const posted = (
      await as('owner').post(`/write-offs/${wo.id}/post`).expect(200)
    ).body as WriteOffBody;
    expect(posted.items[0].batches).toEqual([
      expect.objectContaining({ batchId: old, qty: 4 }),
      expect.objectContaining({ batchId: fresh, qty: 2 }),
    ]);
    expect(posted.items[1].batches).toEqual([
      expect.objectContaining({ batchId: fresh, qty: 4 }),
    ]);
    expect(posted.totalCost).toBe(String(4 * 100 + 2 * 300 + 4 * 300));
    expect(await remaining(old)).toBe(0);
    expect(await remaining(fresh)).toBe(0);
    expect(await physical(v.id)).toBe(0);
  });

  it('answers 409 insufficient_stock and writes nothing', async () => {
    const [a, b] = [await newVariant(), await newVariant()];
    const batch = await stockUp(a.id, 3, '100');
    await stockUp(b.id, 1, '100');
    const wo = await draft([line(a.id, 2), line(b.id, 5)]);

    const res = await as('owner').post(`/write-offs/${wo.id}/post`).expect(409);
    expect(res.body).toMatchObject({
      code: 'insufficient_stock',
      items: [
        {
          locationId: SHOP_A,
          variantId: b.id,
          available: 1,
          requested: 5,
        },
      ],
    });
    expect((await read(wo.id)).status).toBe('draft');
    expect(await physical(a.id)).toBe(3);
    expect(await remaining(batch)).toBe(3);
    expect(await writeOffMovements(a.id)).toHaveLength(0);
    expect((await read(wo.id)).items.every((i) => i.movementId === null)).toBe(
      true,
    );
  });

  it('answers 409 insufficient_batch_stock and writes nothing', async () => {
    const v = await newVariant();
    const old = await stockUp(v.id, 10, '100', OLD);
    const fresh = await stockUp(v.id, 2, '300', FRESH);
    // Stock is enough in total (12), but the chosen batch holds 2.
    const wo = await draft([line(v.id, 3, { batchId: fresh }), line(v.id, 1)]);

    const res = await as('owner').post(`/write-offs/${wo.id}/post`).expect(409);
    expect(res.body).toMatchObject({
      code: 'insufficient_batch_stock',
      items: [{ batchId: fresh, available: 2, requested: 3 }],
    });
    expect((await read(wo.id)).status).toBe('draft');
    expect(await physical(v.id)).toBe(12);
    expect(await remaining(old)).toBe(10);
    expect(await remaining(fresh)).toBe(2);
    expect(await writeOffMovements(v.id)).toHaveLength(0);
  });

  it('posts once: a repeat and parallel requests write the movements once', async () => {
    const v = await newVariant();
    await stockUp(v.id, 10, '100');
    const wo = await draft([line(v.id, 4)]);

    const results = await Promise.all(
      [1, 2, 3].map(() => as('owner').post(`/write-offs/${wo.id}/post`)),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    const again = await as('owner')
      .post(`/write-offs/${wo.id}/post`)
      .expect(200);
    expect((again.body as WriteOffBody).totalCost).toBe('400');
    expect(await physical(v.id)).toBe(6);
    expect(await writeOffMovements(v.id)).toHaveLength(1);
  });

  it('keeps a posted write-off final and a cancelled one closed', async () => {
    const v = await newVariant();
    await stockUp(v.id, 10, '100');
    const posted = await draft([line(v.id, 1)]);
    await as('owner').post(`/write-offs/${posted.id}/post`).expect(200);
    await as('owner')
      .patch(`/write-offs/${posted.id}`, { note: 'late' })
      .expect(409);
    await as('owner').post(`/write-offs/${posted.id}/cancel`).expect(409);

    const dropped = await draft([line(v.id, 1)]);
    const cancelled = (
      await as('owner').post(`/write-offs/${dropped.id}/cancel`).expect(200)
    ).body as WriteOffBody;
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelledAt).not.toBeNull();
    await as('owner').post(`/write-offs/${dropped.id}/cancel`).expect(200);
    await as('owner').post(`/write-offs/${dropped.id}/post`).expect(409);
    await as('owner')
      .patch(`/write-offs/${dropped.id}`, { note: 'late' })
      .expect(409);
    expect(await physical(v.id)).toBe(9);
  });

  it('answers 404 for an unknown id', async () => {
    const id = randomUUID();
    await as('owner').get(`/write-offs/${id}`).expect(404);
    await as('owner').patch(`/write-offs/${id}`, { note: 'x' }).expect(404);
    await as('owner').post(`/write-offs/${id}/post`).expect(404);
    await as('owner').post(`/write-offs/${id}/cancel`).expect(404);
  });

  it('refuses invalid documents with 400 at create and change', async () => {
    const [v, w] = [await newVariant(), await newVariant()];
    const batchV = await stockUp(v.id, 5, '100');
    const batchW = await stockUp(w.id, 5, '100');
    const batchB = await stockUp(v.id, 5, '100', OLD, SHOP_B);
    const closed = await stockUp(v.id, 1, '100', OLD);
    const closer = await draft([line(v.id, 1, { batchId: closed })]);
    await as('owner').post(`/write-offs/${closer.id}/post`).expect(200);
    expect(await remaining(closed)).toBe(0);

    const post = (body: object) => as('owner').post('/write-offs', body);
    const base = { locationId: SHOP_A, items: [line(v.id, 1)] };

    await post({ ...base, locationId: ARCHIVED_SHOP }).expect(400);
    await post({ ...base, items: [line(randomUUID(), 1)] }).expect(400);
    await post({ ...base, items: [line(v.id, 1, { batchId: batchW })] }).expect(
      400,
    );
    await post({ ...base, items: [line(v.id, 1, { batchId: batchB })] }).expect(
      400,
    );
    await post({ ...base, items: [line(v.id, 1, { batchId: closed })] }).expect(
      400,
    );
    await post({
      ...base,
      items: [line(v.id, 1, { batchId: randomUUID() })],
    }).expect(400);
    await post({ ...base, items: [line(v.id, 1, { reason: 'other' })] }).expect(
      400,
    );
    await post({
      ...base,
      items: [line(v.id, 1), line(v.id, 2)],
    }).expect(400);
    await post({ ...base, items: [] }).expect(400);
    await post({ ...base, items: [line(v.id, 0)] }).expect(400);
    await post({ ...base, items: [line(v.id, 1, { reason: 'bored' })] }).expect(
      400,
    );
    await post({ ...base, note: '' }).expect(400);

    // `other` with a note, the same variant with a different reason or batch.
    const ok = await draft(
      [
        line(v.id, 1, { reason: 'other' }),
        line(v.id, 1),
        line(v.id, 1, { batchId: batchV }),
      ],
      { note: 'display' },
    );
    expect(ok.items).toHaveLength(3);

    await as('owner').patch(`/write-offs/${ok.id}`, { note: null }).expect(400);
    await as('owner')
      .patch(`/write-offs/${ok.id}`, {
        items: [line(v.id, 1, { batchId: batchB })],
      })
      .expect(400);
    await as('owner')
      .patch(`/write-offs/${ok.id}`, { locationId: ARCHIVED_SHOP })
      .expect(400);
    await as('owner').patch(`/write-offs/${ok.id}`, {}).expect(400);
    expect((await read(ok.id)).items).toHaveLength(3);
  });

  it('checks again at posting when the data became invalid', async () => {
    const directory = app.get(LocationsService);
    const v = await newVariant();
    const batch = await stockUp(v.id, 5, '100');

    // Batch closed after the draft was saved.
    const pinned = await draft([line(v.id, 2, { batchId: batch })]);
    const drain = await draft([line(v.id, 5, { batchId: batch })]);
    await as('owner').post(`/write-offs/${drain.id}/post`).expect(200);
    await as('owner').post(`/write-offs/${pinned.id}/post`).expect(400);
    expect((await read(pinned.id)).status).toBe('draft');

    // Location archived after the draft was saved.
    const shop = await directory.create({
      name: `${TAG} temp`,
      kind: 'store',
      address: 'Test street 2',
      latitude: 50.45,
      longitude: 30.52,
      hours: [],
    });
    extraLocationIds.push(shop.id);
    const w = await newVariant();
    await stockUp(w.id, 3, '100', OLD, shop.id);
    const wo = (
      await as('owner')
        .post('/write-offs', { locationId: shop.id, items: [line(w.id, 1)] })
        .expect(201)
    ).body as WriteOffBody;
    await directory.update(shop.id, { status: 'archived' });
    await as('owner').post(`/write-offs/${wo.id}/post`).expect(400);
    expect(await physical(w.id, shop.id)).toBe(3);
  });

  it('writes off a soft-deleted variant that still has stock', async () => {
    const v = await newVariant();
    await stockUp(v.id, 5, '100');
    const wo = await draft([line(v.id, 2)]);
    await as('owner').delete(`/products/${v.productId}`).expect(204);
    const posted = (
      await as('owner').post(`/write-offs/${wo.id}/post`).expect(200)
    ).body as WriteOffBody;
    expect(posted.items[0]).toMatchObject({ sku: v.sku, cost: '200' });
    expect(await physical(v.id)).toBe(3);
    // Drafting a new one for the deleted variant is fine too.
    await draft([line(v.id, 1)]);
  });

  it('lets a florist write off at their location and hides the costs', async () => {
    const v = await newVariant();
    const batch = await stockUp(v.id, 10, '100');
    const own = await draft([line(v.id, 3)], {}, 'florist');
    expect(own.totalCost).toBeNull();
    const posted = (
      await as('florist').post(`/write-offs/${own.id}/post`).expect(200)
    ).body as WriteOffBody;
    expect(posted.totalCost).toBeNull();
    expect(posted.items[0].cost).toBeNull();
    expect(posted.items[0].batches).toEqual([
      expect.objectContaining({ batchId: batch, qty: 3, unitCost: null }),
    ]);
    const seen = (await as('florist').get(`/write-offs/${own.id}`).expect(200))
      .body as WriteOffBody;
    expect(seen.items[0].batches[0].unitCost).toBeNull();
    // The owner sees the costs of the same document.
    expect((await read(own.id)).totalCost).toBe('300');
    const page = (await as('florist').get('/write-offs').expect(200))
      .body as Page;
    expect(page.items.every((i) => i.totalCost === null)).toBe(true);

    // Another location: 403 on every route.
    await as('florist')
      .post('/write-offs', { locationId: SHOP_B, items: [line(v.id, 1)] })
      .expect(403);
    const foreign = (
      await as('owner')
        .post('/write-offs', { locationId: SHOP_B, items: [line(v.id, 1)] })
        .expect(201)
    ).body as WriteOffBody;
    await as('florist').get(`/write-offs/${foreign.id}`).expect(403);
    await as('florist')
      .patch(`/write-offs/${foreign.id}`, { note: 'x' })
      .expect(403);
    await as('florist').post(`/write-offs/${foreign.id}/post`).expect(403);
    await as('florist').post(`/write-offs/${foreign.id}/cancel`).expect(403);
    await as('florist').get(`/write-offs?locationId=${SHOP_B}`).expect(403);
    // Moving an own draft to another location is refused as well.
    const mine = await draft([line(v.id, 1)], {}, 'florist');
    await as('florist')
      .patch(`/write-offs/${mine.id}`, { locationId: SHOP_B })
      .expect(403);
  });

  it('refuses a courier and an anonymous caller', async () => {
    const v = await newVariant();
    const wo = await draft([line(v.id, 1)]);
    for (const who of ['courier', null]) {
      const status = who ? 403 : 401;
      await as(who).get('/write-offs').expect(status);
      await as(who).get(`/write-offs/${wo.id}`).expect(status);
      await as(who)
        .post('/write-offs', { locationId: SHOP_A, items: [line(v.id, 1)] })
        .expect(status);
      await as(who).patch(`/write-offs/${wo.id}`, { note: 'x' }).expect(status);
      await as(who).post(`/write-offs/${wo.id}/post`).expect(status);
      await as(who).post(`/write-offs/${wo.id}/cancel`).expect(status);
    }
  });

  it('lists newest first, filters by status and location, scopes florists and pages', async () => {
    const directory = app.get(LocationsService);
    const shop = await directory.create({
      name: `${TAG} list`,
      kind: 'store',
      address: 'Test street 3',
      latitude: 50.45,
      longitude: 30.52,
      hours: [],
    });
    extraLocationIds.push(shop.id);
    const v = await newVariant();
    await stockUp(v.id, 10, '100', OLD, shop.id);
    const create = async (locationId: string) =>
      (
        await as('owner')
          .post('/write-offs', { locationId, items: [line(v.id, 1)] })
          .expect(201)
      ).body as WriteOffBody;
    const first = await create(shop.id);
    const second = await create(shop.id);
    const third = await create(shop.id);
    const elsewhere = await create(SHOP_B);
    await as('owner').post(`/write-offs/${second.id}/post`).expect(200);
    await as('owner').post(`/write-offs/${third.id}/cancel`).expect(200);

    const ids = async (query: string, who = 'owner') =>
      (
        (await as(who).get(`/write-offs${query}`).expect(200)).body as Page
      ).items.map((i) => i.id);
    expect(await ids(`?locationId=${shop.id}`)).toEqual([
      third.id,
      second.id,
      first.id,
    ]);
    expect(await ids(`?locationId=${shop.id}&status=posted`)).toEqual([
      second.id,
    ]);
    expect(await ids(`?locationId=${shop.id}&status=cancelled`)).toEqual([
      third.id,
    ]);
    expect(await ids(`?locationId=${SHOP_B}`)).toContain(elsewhere.id);
    expect(await ids(`?locationId=${SHOP_B}`)).not.toContain(first.id);
    const summary = (
      (await as('owner').get(`/write-offs?locationId=${shop.id}`).expect(200))
        .body as Page
    ).items[2];
    expect(summary).toMatchObject({ id: first.id, itemCount: 1 });
    expect(summary).not.toHaveProperty('items');

    const page1 = (
      await as('owner')
        .get(`/write-offs?locationId=${shop.id}&limit=2`)
        .expect(200)
    ).body as Page;
    expect(page1.items.map((i) => i.id)).toEqual([third.id, second.id]);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = (
      await as('owner')
        .get(
          `/write-offs?locationId=${shop.id}&limit=2&cursor=${page1.nextCursor}`,
        )
        .expect(200)
    ).body as Page;
    expect(page2.items.map((i) => i.id)).toEqual([first.id]);
    expect(page2.nextCursor).toBeNull();

    // A florist of SHOP_A never sees the documents of other locations.
    const visible = await ids('?limit=100', 'florist');
    expect(visible).not.toContain(first.id);
    expect(visible).not.toContain(elsewhere.id);
    await as('owner').get('/write-offs?status=bogus').expect(400);
    await as('owner').get('/write-offs?limit=0').expect(400);
  });
});
