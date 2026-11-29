// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, gt, inArray, like } from 'drizzle-orm';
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
  stockCountItems,
  stockCounts,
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
  expectedQty: number;
  countedQty: number;
  differenceQty: number;
  reason: string | null;
  movementId: string | null;
  cost: string | null;
  batches: {
    batchId: string;
    qty: number;
    receivedAt: string;
    unitCost: string | null;
  }[];
}

interface CountBody {
  id: string;
  number: string;
  status: string;
  locationId: string;
  note: string | null;
  countedAt: string;
  shortageCost: string | null;
  surplusCost: string | null;
  postedBy: string | null;
  postedAt: string | null;
  cancelledAt: string | null;
  items: ItemBody[];
  [key: string]: unknown;
}

describe('Stock counts (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP_A: string;
  let SHOP_B: string;
  let ARCHIVED_SHOP: string;
  let SUPPLIER: string;
  const userIds: string[] = [];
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
      email: `e2e-sc-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    tokens[who] = (await app.get(SessionStore).create(user.id)).token;
    return user.id;
  };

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

  /** Writes pieces off through a posted write-off. */
  const writeOff = async (variantId: string, qty: number, batchId?: string) => {
    const { body } = await as('owner')
      .post('/write-offs', {
        locationId: SHOP_A,
        items: [
          { variantId, qty, reason: 'wilted', ...(batchId && { batchId }) },
        ],
      })
      .expect(201);
    await as('owner').post(`/write-offs/${body.id}/post`).expect(200);
  };

  const line = (variantId: string, countedQty: number, extra: object = {}) => ({
    variantId,
    countedQty,
    ...extra,
  });
  const draft = async (
    items: object[],
    extra: object = {},
    who = 'owner',
  ): Promise<CountBody> =>
    (
      await as(who)
        .post('/stock-counts', { locationId: SHOP_A, items, ...extra })
        .expect(201)
    ).body as CountBody;
  const read = async (id: string): Promise<CountBody> =>
    (await as('admin').get(`/stock-counts/${id}`).expect(200))
      .body as CountBody;
  const post = async (id: string): Promise<CountBody> =>
    (await as('owner').post(`/stock-counts/${id}/post`).expect(200))
      .body as CountBody;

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
  const adjustments = (variantId: string) =>
    db
      .select()
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.variantId, variantId),
          eq(stockMovements.type, 'count_adjustment'),
        ),
      );
  const batchOf = async (movementId: string | null) => {
    const [batch] = await db
      .select()
      .from(stockBatches)
      .where(eq(stockBatches.movementId, movementId as string));
    return batch;
  };
  /** The batch invariant: the open batches add up to the stock. */
  const expectInvariant = async (variantId: string, locationId = SHOP_A) => {
    const batches = await db
      .select({ q: stockBatches.qtyRemaining })
      .from(stockBatches)
      .where(
        and(
          eq(stockBatches.variantId, variantId),
          eq(stockBatches.locationId, locationId),
          gt(stockBatches.qtyRemaining, 0),
        ),
      );
    expect(batches.reduce((sum, b) => sum + b.q, 0)).toBe(
      (await physical(variantId, locationId)) ?? 0,
    );
  };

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
    const locationIds = [SHOP_A, SHOP_B, ARCHIVED_SHOP];
    const countIds = (
      await db
        .select({ id: stockCounts.id })
        .from(stockCounts)
        .where(inArray(stockCounts.locationId, locationIds))
    ).map((c) => c.id);
    if (countIds.length) {
      await db
        .delete(stockCountItems)
        .where(inArray(stockCountItems.countId, countIds));
      await db.delete(stockCounts).where(inArray(stockCounts.id, countIds));
    }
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

  it('snapshots the expected quantity, skips equal lines and posts the difference', async () => {
    const v = await newVariant();
    const equal = await newVariant();
    const unseen = await newVariant();
    await stockUp(v.id, 10, '100');
    await stockUp(equal.id, 4, '100');

    const created = await draft(
      [
        line(v.id, 7, { reason: 'wilted overnight' }),
        line(equal.id, 4),
        line(unseen.id, 3),
      ],
      { note: 'evening count' },
    );
    expect(created).toMatchObject({
      status: 'draft',
      locationId: SHOP_A,
      note: 'evening count',
      shortageCost: null,
      surplusCost: null,
      postedBy: null,
      postedAt: null,
    });
    expect(created.number).toMatch(/^SC-\d+$/);
    expect(created.items[0]).toMatchObject({
      sku: v.sku,
      expectedQty: 10,
      countedQty: 7,
      differenceQty: -3,
      reason: 'wilted overnight',
      movementId: null,
      cost: null,
      batches: [],
    });
    expect(created.items[1]).toMatchObject({
      expectedQty: 4,
      differenceQty: 0,
    });
    expect(created.items[2]).toMatchObject({
      expectedQty: 0,
      countedQty: 3,
      differenceQty: 3,
    });
    expect(await physical(v.id)).toBe(10);

    // A PATCH with items snapshots again and moves counted_at; without items it keeps both.
    const kept = (
      await as('owner')
        .patch(`/stock-counts/${created.id}`, { note: null })
        .expect(200)
    ).body as CountBody;
    expect(kept.note).toBeNull();
    expect(kept.countedAt).toBe(created.countedAt);
    expect(kept.items.map((i) => i.id)).toEqual(created.items.map((i) => i.id));
    const resaved = (
      await as('owner')
        .patch(`/stock-counts/${created.id}`, {
          items: [
            line(v.id, 7, { reason: 'wilted overnight' }),
            line(equal.id, 4),
            line(unseen.id, 3),
          ],
        })
        .expect(200)
    ).body as CountBody;
    expect(new Date(resaved.countedAt).getTime()).toBeGreaterThan(
      new Date(created.countedAt).getTime(),
    );

    const posted = await post(created.id);
    expect(posted.status).toBe('posted');
    expect(posted.postedAt).not.toBeNull();
    expect(posted.items[1]).toMatchObject({ movementId: null, cost: '0' });
    expect(await adjustments(equal.id)).toHaveLength(0);
    expect(await physical(equal.id)).toBe(4);

    const [shortage] = await adjustments(v.id);
    expect(shortage).toMatchObject({
      qty: -3,
      qtyAfter: 7,
      sourceType: 'stock_count',
      sourceId: created.id,
      reason: 'wilted overnight',
    });
    expect(posted.items[0].movementId).toBe(shortage.id);
    const [found] = await adjustments(unseen.id);
    expect(found).toMatchObject({ qty: 3, qtyAfter: 3 });
    expect(await physical(v.id)).toBe(7);
    expect(await physical(unseen.id)).toBe(3);
    await expectInvariant(v.id);
  });

  it('keeps a movement made between saving and posting', async () => {
    const v = await newVariant();
    await stockUp(v.id, 10, '100');
    const created = await draft([line(v.id, 8)]);
    await writeOff(v.id, 2);
    expect(await physical(v.id)).toBe(8);

    await post(created.id);
    // The count wanted 2 pieces fewer than it saw: 8 - 2, not 8.
    expect(await physical(v.id)).toBe(6);
    const [movement] = await adjustments(v.id);
    expect(movement).toMatchObject({ qty: -2, qtyAfter: 6 });
    await expectInvariant(v.id);
  });

  it('takes a shortage FIFO and costs it by the consumed shares', async () => {
    const v = await newVariant();
    const [old, fresh] = [
      await stockUp(v.id, 3, '100', OLD),
      await stockUp(v.id, 10, '300', FRESH),
    ];
    const created = await draft([line(v.id, 8)]);
    expect(created.items[0].expectedQty).toBe(13);

    const posted = await post(created.id);
    expect(posted.items[0].cost).toBe('900');
    expect(posted.items[0].batches).toMatchObject([
      { batchId: old, qty: 3, unitCost: '100' },
      { batchId: fresh, qty: 2, unitCost: '300' },
    ]);
    expect(posted).toMatchObject({ shortageCost: '900', surplusCost: '0' });
    await expectInvariant(v.id);
  });

  it('answers 409 insufficient_stock when the shelf emptied meanwhile and writes nothing', async () => {
    const v = await newVariant();
    await stockUp(v.id, 5, '100');
    const created = await draft([line(v.id, 0)]);
    await writeOff(v.id, 3);

    const { body } = await as('owner')
      .post(`/stock-counts/${created.id}/post`)
      .expect(409);
    expect(JSON.stringify(body)).toContain('insufficient_stock');
    expect((await read(created.id)).status).toBe('draft');
    expect(await adjustments(v.id)).toHaveLength(0);
    expect(await physical(v.id)).toBe(2);
    await expectInvariant(v.id);
  });

  it('gives found pieces the latest batch of the location, closed ones included, then the network, then cost 0', async () => {
    const closed = await newVariant();
    const network = await newVariant();
    const never = await newVariant();
    // Latest at the location is the fresh batch; it is then closed by a pinned write-off.
    await stockUp(closed.id, 5, '50', OLD);
    const freshBatch = await stockUp(closed.id, 3, '120', FRESH);
    await writeOff(closed.id, 3, freshBatch);
    expect(await physical(closed.id)).toBe(5);
    // Stock only at the other shop.
    await stockUp(network.id, 2, '70', FRESH, SHOP_B);
    await stockUp(network.id, 2, '90', OLD, SHOP_B);

    const created = await draft([
      line(closed.id, 7),
      line(network.id, 1),
      line(never.id, 4),
    ]);
    const before = Date.now();
    const posted = await post(created.id);

    const [a, b, c] = posted.items;
    const batchA = await batchOf(a.movementId);
    expect(batchA).toMatchObject({
      qtyReceived: 2,
      qtyRemaining: 2,
      unitCost: 120n,
    });
    expect(batchA.receivedAt.toISOString()).toBe(FRESH);
    expect(a.cost).toBe('240');
    expect(a.batches).toEqual([
      { batchId: batchA.id, qty: 2, receivedAt: FRESH, unitCost: '120' },
    ]);

    const batchB = await batchOf(b.movementId);
    expect(batchB.unitCost).toBe(70n);
    expect(batchB.receivedAt.toISOString()).toBe(FRESH);
    expect(b.cost).toBe('70');

    const batchC = await batchOf(c.movementId);
    expect(batchC.unitCost).toBe(0n);
    expect(batchC.receivedAt.getTime()).toBeGreaterThanOrEqual(before - 5000);
    expect(c.cost).toBe('0');
    expect(posted).toMatchObject({ shortageCost: '0', surplusCost: '310' });
    for (const id of [closed.id, never.id]) await expectInvariant(id);
    await expectInvariant(network.id);
  });

  it('posts an all-equal count without movements and with zero costs', async () => {
    const v = await newVariant();
    await stockUp(v.id, 6, '100');
    const created = await draft([line(v.id, 6)]);
    const posted = await post(created.id);
    expect(posted).toMatchObject({
      status: 'posted',
      shortageCost: '0',
      surplusCost: '0',
    });
    expect(posted.items[0]).toMatchObject({ movementId: null, cost: '0' });
    expect(await adjustments(v.id)).toHaveLength(0);
    expect(await physical(v.id)).toBe(6);
  });

  it('posts once and keeps final and cancelled documents closed', async () => {
    const v = await newVariant();
    await stockUp(v.id, 6, '100');
    const created = await draft([line(v.id, 4)]);
    const results = await Promise.all([
      as('owner').post(`/stock-counts/${created.id}/post`),
      as('owner').post(`/stock-counts/${created.id}/post`),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    await post(created.id);
    expect(await adjustments(v.id)).toHaveLength(1);
    expect(await physical(v.id)).toBe(4);

    await as('owner')
      .patch(`/stock-counts/${created.id}`, { note: 'late' })
      .expect(409);
    await as('owner').post(`/stock-counts/${created.id}/cancel`).expect(409);

    const dropped = await draft([line(v.id, 1)]);
    const cancelled = (
      await as('owner').post(`/stock-counts/${dropped.id}/cancel`).expect(200)
    ).body as CountBody;
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelledAt).not.toBeNull();
    await as('owner').post(`/stock-counts/${dropped.id}/post`).expect(409);
    await as('owner').post(`/stock-counts/${dropped.id}/cancel`).expect(200);
    await as('owner')
      .patch(`/stock-counts/${dropped.id}`, { note: 'x' })
      .expect(409);
    expect(await physical(v.id)).toBe(4);
  });

  it('re-reads the expected quantities when the location changes', async () => {
    const v = await newVariant();
    await stockUp(v.id, 5, '100', OLD, SHOP_A);
    await stockUp(v.id, 9, '100', OLD, SHOP_B);
    const created = await draft([line(v.id, 5)]);
    expect(created.items[0].expectedQty).toBe(5);
    const moved = (
      await as('owner')
        .patch(`/stock-counts/${created.id}`, { locationId: SHOP_B })
        .expect(200)
    ).body as CountBody;
    expect(moved.locationId).toBe(SHOP_B);
    expect(moved.items[0]).toMatchObject({ expectedQty: 9, countedQty: 5 });
    await as('owner').post(`/stock-counts/${created.id}/post`).expect(200);
    expect(await physical(v.id, SHOP_B)).toBe(5);
    expect(await physical(v.id, SHOP_A)).toBe(5);
  });

  it('answers 404 for an unknown id', async () => {
    const id = randomUUID();
    await as('owner').get(`/stock-counts/${id}`).expect(404);
    await as('owner').patch(`/stock-counts/${id}`, { note: 'x' }).expect(404);
    await as('owner').post(`/stock-counts/${id}/post`).expect(404);
    await as('owner').post(`/stock-counts/${id}/cancel`).expect(404);
  });

  it('refuses invalid documents with 400', async () => {
    const v = await newVariant();
    const create = (body: object) =>
      as('owner').post('/stock-counts', { locationId: SHOP_A, ...body });
    await create({ items: [line(v.id, 1), line(v.id, 2)] }).expect(400);
    await create({ items: [] }).expect(400);
    await create({ items: [line(v.id, -1)] }).expect(400);
    await create({ items: [line(v.id, 1.5)] }).expect(400);
    await create({ items: [line(v.id, 1_000_001)] }).expect(400);
    await create({ items: [line(v.id, 1, { reason: ' ' })] }).expect(400);
    await create({
      items: [line(v.id, 1, { reason: 'x'.repeat(501) })],
    }).expect(400);
    await create({ items: [line(v.id, 1)], note: '' }).expect(400);
    await create({
      items: [line(v.id, 1)],
      note: 'x'.repeat(2001),
    }).expect(400);
    // Distinct ids, so only the line limit can refuse the body.
    const tooMany = await create({
      items: Array.from({ length: 1001 }, () => line(randomUUID(), 1)),
    }).expect(400);
    expect(JSON.stringify(tooMany.body)).not.toContain('Unknown variants');
    const unknown = randomUUID();
    const { body } = await create({ items: [line(unknown, 1)] }).expect(400);
    expect(JSON.stringify(body)).toContain(unknown);
    await create({ locationId: ARCHIVED_SHOP, items: [line(v.id, 1)] }).expect(
      400,
    );

    const created = await draft([line(v.id, 1)]);
    await as('owner').patch(`/stock-counts/${created.id}`, {}).expect(400);
    await as('owner')
      .patch(`/stock-counts/${created.id}`, { items: [] })
      .expect(400);
    await as('owner')
      .patch(`/stock-counts/${created.id}`, { items: [line(unknown, 1)] })
      .expect(400);
    await as('owner')
      .patch(`/stock-counts/${created.id}`, { locationId: ARCHIVED_SHOP })
      .expect(400);
  });

  it('counts a soft-deleted variant that still has stock', async () => {
    const v = await newVariant();
    await stockUp(v.id, 4, '100');
    const created = await draft([line(v.id, 2)]);
    await as('owner').delete(`/products/${v.productId}`).expect(204);
    await post(created.id);
    expect(await physical(v.id)).toBe(2);
    await draft([line(v.id, 1)]);
  });

  it('lets a florist count at their location and hides the costs', async () => {
    const v = await newVariant();
    await stockUp(v.id, 5, '100');
    const created = await draft([line(v.id, 3)], {}, 'florist');
    expect(created).toMatchObject({ shortageCost: null, surplusCost: null });
    const posted = (
      await as('florist').post(`/stock-counts/${created.id}/post`).expect(200)
    ).body as CountBody;
    expect(posted).toMatchObject({
      status: 'posted',
      shortageCost: null,
      surplusCost: null,
    });
    expect(posted.items[0]).toMatchObject({ cost: null, differenceQty: -2 });
    expect(posted.items[0].batches[0].unitCost).toBeNull();
    const owner = await read(created.id);
    expect(owner.shortageCost).toBe('200');
    expect(owner.items[0].cost).toBe('200');

    const elsewhere = (
      await as('owner')
        .post('/stock-counts', { locationId: SHOP_B, items: [line(v.id, 1)] })
        .expect(201)
    ).body as CountBody;
    await as('florist')
      .post('/stock-counts', { locationId: SHOP_B, items: [line(v.id, 1)] })
      .expect(403);
    await as('florist').get(`/stock-counts/${elsewhere.id}`).expect(403);
    await as('florist')
      .patch(`/stock-counts/${elsewhere.id}`, { note: 'x' })
      .expect(403);
    await as('florist').post(`/stock-counts/${elsewhere.id}/post`).expect(403);
    await as('florist')
      .post(`/stock-counts/${elsewhere.id}/cancel`)
      .expect(403);
    const draftHere = await draft([line(v.id, 1)]);
    await as('florist')
      .patch(`/stock-counts/${draftHere.id}`, { locationId: SHOP_B })
      .expect(403);
  });

  it('refuses a courier and an anonymous caller', async () => {
    const v = await newVariant();
    const created = await draft([line(v.id, 1)]);
    for (const who of ['courier', null]) {
      const status = who ? 403 : 401;
      await as(who).get('/stock-counts').expect(status);
      await as(who).get(`/stock-counts/${created.id}`).expect(status);
      await as(who)
        .post('/stock-counts', { locationId: SHOP_A, items: [line(v.id, 1)] })
        .expect(status);
      await as(who)
        .patch(`/stock-counts/${created.id}`, { note: 'x' })
        .expect(status);
      await as(who).post(`/stock-counts/${created.id}/post`).expect(status);
      await as(who).post(`/stock-counts/${created.id}/cancel`).expect(status);
    }
  });

  it('lists newest first, filters, scopes florists and pages', async () => {
    const v = await newVariant();
    await stockUp(v.id, 10, '100');
    const first = await draft([line(v.id, 9)]);
    const second = await draft([line(v.id, 9)]);
    const third = await draft([line(v.id, 9)]);
    const elsewhere = (
      await as('owner')
        .post('/stock-counts', { locationId: SHOP_B, items: [line(v.id, 1)] })
        .expect(201)
    ).body as CountBody;
    await as('owner').post(`/stock-counts/${second.id}/post`).expect(200);
    await as('owner').post(`/stock-counts/${third.id}/cancel`).expect(200);

    type Page = {
      items: { id: string; itemCount: number }[];
      nextCursor: string | null;
    };
    const ids = async (query: string, who = 'owner') =>
      (
        (await as(who).get(`/stock-counts${query}`).expect(200)).body as Page
      ).items.map((i) => i.id);
    expect(await ids(`?locationId=${SHOP_A}&limit=100`)).toEqual(
      expect.arrayContaining([third.id, second.id, first.id]),
    );
    const order = await ids(`?locationId=${SHOP_A}&limit=100`);
    expect(order.indexOf(third.id)).toBeLessThan(order.indexOf(second.id));
    expect(order.indexOf(second.id)).toBeLessThan(order.indexOf(first.id));
    expect(
      await ids(`?locationId=${SHOP_A}&status=posted&limit=100`),
    ).toContain(second.id);
    expect(
      await ids(`?locationId=${SHOP_A}&status=posted&limit=100`),
    ).not.toContain(first.id);
    expect(await ids(`?locationId=${SHOP_B}&limit=100`)).toContain(
      elsewhere.id,
    );
    expect(await ids(`?locationId=${SHOP_B}&limit=100`)).not.toContain(
      first.id,
    );
    const summary = (
      (
        await as('owner')
          .get(`/stock-counts?locationId=${SHOP_B}&limit=100`)
          .expect(200)
      ).body as Page
    ).items.find((i) => i.id === elsewhere.id);
    expect(summary).toMatchObject({ id: elsewhere.id, itemCount: 1 });
    expect(summary).not.toHaveProperty('items');

    const page1 = (
      await as('owner')
        .get(`/stock-counts?locationId=${SHOP_A}&limit=2`)
        .expect(200)
    ).body as Page;
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = (
      await as('owner')
        .get(
          `/stock-counts?locationId=${SHOP_A}&limit=2&cursor=${page1.nextCursor}`,
        )
        .expect(200)
    ).body as Page;
    expect(page2.items.length).toBeGreaterThan(0);
    expect(page2.items[0].id).not.toBe(page1.items[1].id);

    const visible = await ids('?limit=100', 'florist');
    expect(visible).toContain(first.id);
    expect(visible).not.toContain(elsewhere.id);
    await as('owner').get('/stock-counts?status=bogus').expect(400);
    await as('owner').get('/stock-counts?limit=0').expect(400);
  });
});
