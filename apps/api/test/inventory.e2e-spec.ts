// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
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
} from '../src/inventory/inventory.schema.js';
import { StockLedger } from '../src/inventory/stock-ledger.service.js';
import type { StockMovementLine } from '../src/inventory/stock-plan.js';
import { InsufficientStockException } from '../src/inventory/stock-plan.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';

/** Every slug, SKU and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

describe('Inventory: stock ledger (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let ledger: StockLedger;
  let SHOP_A: string;
  let SHOP_B: string;
  let ARCHIVED: string;
  const userIds: string[] = [];
  const tokens = {} as Record<string, string>;
  let counter = 0;

  const unique = () => `${TAG}-${++counter}`;
  const as = (who: string) => ({
    get: (url: string) =>
      request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string, body: object) =>
      request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${tokens[who]}`)
        .send(body),
    delete: (url: string) =>
      request(app.getHttpServer())
        .delete(url)
        .set('Authorization', `Bearer ${tokens[who]}`),
  });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-inv-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    tokens[who] = (await app.get(SessionStore).create(user.id)).token;
    return user.id;
  };

  /** A product with its master variant; returns the variant. */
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

  const receipt = (
    variantId: string,
    qty: number,
    locationId = SHOP_A,
    unitCost = 100n,
    receivedAt?: Date,
  ): StockMovementLine => ({
    locationId,
    variantId,
    type: 'receipt',
    qty,
    batch: { unitCost, receivedAt },
  });
  const sale = (
    variantId: string,
    qty: number,
    locationId = SHOP_A,
  ): StockMovementLine => ({
    locationId,
    variantId,
    type: 'sale_pos',
    qty: -qty,
  });

  const apply = (
    lines: StockMovementLine[],
    source: {
      type: 'goods_receipt' | 'order' | 'stock_transfer' | 'return';
      id: string;
    } = {
      type: lines[0].type === 'receipt' ? 'goods_receipt' : 'order',
      id: randomUUID(),
    },
    userId: string | null = null,
  ) => db.transaction((tx) => ledger.applyMovements(tx, source, userId, lines));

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
  const batchesOf = (variantId: string) =>
    db
      .select()
      .from(stockBatches)
      .where(eq(stockBatches.variantId, variantId))
      .orderBy(stockBatches.receivedAt, stockBatches.id);
  const consumptionsOf = (variantId: string) =>
    db
      .select({ c: stockBatchConsumptions })
      .from(stockBatchConsumptions)
      .innerJoin(
        stockBatches,
        eq(stockBatches.id, stockBatchConsumptions.batchId),
      )
      .where(eq(stockBatches.variantId, variantId))
      .then((rows) => rows.map((r) => r.c));
  const movementsOf = (variantId: string) =>
    db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.variantId, variantId))
      .orderBy(stockMovements.id);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    ledger = app.get(StockLedger);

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
    [SHOP_A, SHOP_B, ARCHIVED] = (
      await Promise.all([shop('A'), shop('B'), shop('archived')])
    ).map((l) => l.id);
    await directory.update(ARCHIVED, { status: 'archived' });

    await staff('owner', 'owner', []);
    await staff('florist', 'florist', [SHOP_A, ARCHIVED]);
    await staff('admin', 'admin', []);
    await staff('courier', 'courier', [SHOP_A]);
  });

  afterAll(async () => {
    const locationIds = [SHOP_A, SHOP_B, ARCHIVED];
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

  it('applies a receipt and a sale: stock and ledger move together', async () => {
    const v = await newVariant();
    const userId = userIds[0];

    const [in10] = await apply([receipt(v.id, 10)], undefined, userId);
    expect(in10).toMatchObject({ qty: 10, qtyAfter: 10, userId });
    expect(await physical(v.id)).toBe(10);

    await apply([sale(v.id, 3)]);
    expect(await physical(v.id)).toBe(7);

    const rows = await movementsOf(v.id);
    expect(rows.map((r) => [r.type, r.qty, r.qtyAfter])).toEqual([
      ['receipt', 10, 10],
      ['sale_pos', -3, 7],
    ]);
  });

  it('refuses a sale below zero with 409 and writes nothing', async () => {
    const v = await newVariant();
    await apply([receipt(v.id, 7)]);

    const error = await apply([sale(v.id, 8)]).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(InsufficientStockException);
    const { items } = error as InsufficientStockException;
    expect(items).toEqual([
      expect.objectContaining({ variantId: v.id, available: 7, requested: 8 }),
    ]);
    expect((error as InsufficientStockException).getStatus()).toBe(409);
    expect(await physical(v.id)).toBe(7);
    expect(await movementsOf(v.id)).toHaveLength(1);
  });

  it('leaves nothing from other lines of a failed document', async () => {
    const a = await newVariant();
    const b = await newVariant();
    await apply([receipt(a.id, 1)]);

    await expect(
      db.transaction((tx) =>
        ledger.applyMovements(tx, { type: 'order', id: randomUUID() }, null, [
          {
            locationId: SHOP_A,
            variantId: b.id,
            type: 'return',
            qty: 5,
            batch: { unitCost: 1n },
          },
          sale(a.id, 100),
        ]),
      ),
    ).rejects.toBeInstanceOf(Error);

    expect(await physical(b.id)).toBeUndefined();
    expect(await movementsOf(b.id)).toHaveLength(0);
    expect(await physical(a.id)).toBe(1);
  });

  it('rejects a wrong sign and a foreign source in the ledger', async () => {
    const v = await newVariant();

    await expect(apply([{ ...receipt(v.id, 1), qty: -1 }])).rejects.toThrow(
      'cannot have quantity',
    );
    await expect(
      apply([receipt(v.id, 1)], { type: 'order', id: randomUUID() }),
    ).rejects.toThrow('cannot come from');
  });

  it('rolls back the ledger when the document fails afterwards', async () => {
    const v = await newVariant();

    await expect(
      db.transaction(async (tx) => {
        await ledger.applyMovements(
          tx,
          { type: 'goods_receipt', id: randomUUID() },
          null,
          [receipt(v.id, 5)],
        );
        throw new Error('document failed');
      }),
    ).rejects.toThrow('document failed');

    expect(await physical(v.id)).toBeUndefined();
    expect(await movementsOf(v.id)).toHaveLength(0);
  });

  it('backs the rules up in the database', async () => {
    const v = await newVariant();
    await apply([receipt(v.id, 1)]);

    await expect(
      db.insert(stockMovements).values({
        locationId: SHOP_A,
        variantId: v.id,
        type: 'receipt',
        qty: -1,
        qtyAfter: 0,
        sourceType: 'goods_receipt',
        sourceId: randomUUID(),
      }),
    ).rejects.toMatchObject({
      cause: { constraint: 'stock_movements_qty_sign' },
    });
    await expect(
      db
        .update(locationStocks)
        .set({ physicalQty: -1 })
        .where(eq(locationStocks.variantId, v.id)),
    ).rejects.toMatchObject({
      cause: { constraint: 'location_stocks_physical_qty' },
    });
    expect(await physical(v.id)).toBe(1);
  });

  it('lets exactly one of two concurrent sales of the last piece succeed', async () => {
    const v = await newVariant();
    await apply([receipt(v.id, 1)]);

    const results = await Promise.allSettled([
      apply([sale(v.id, 1)]),
      apply([sale(v.id, 1)]),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    const rejected = results.find((r) => r.status === 'rejected');
    expect((rejected as PromiseRejectedResult).reason).toBeInstanceOf(
      InsufficientStockException,
    );
    expect(await physical(v.id)).toBe(0);
    expect(
      (await movementsOf(v.id)).filter((m) => m.type === 'sale_pos'),
    ).toHaveLength(1);
    const rows = await batchesOf(v.id);
    expect(rows.reduce((sum, b) => sum + b.qtyRemaining, 0)).toBe(0);
    expect(rows.every((b) => b.qtyRemaining >= 0)).toBe(true);
  });

  it('does not deadlock documents with the same items in opposite order', async () => {
    const a = await newVariant();
    const b = await newVariant();
    await apply([receipt(a.id, 1), receipt(b.id, 1)]);

    const runs = 10;
    const results = await Promise.allSettled(
      Array.from({ length: runs }, () => [
        apply([receipt(a.id, 1), receipt(b.id, 1)]),
        apply([receipt(b.id, 1), receipt(a.id, 1)]),
      ]).flat(),
    );

    expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
    expect(await physical(a.id)).toBe(1 + runs * 2);
    expect(await physical(b.id)).toBe(1 + runs * 2);
    expect(await movementsOf(a.id)).toHaveLength(1 + runs * 2);
  });

  it('does not deadlock when two documents create the same rows first', async () => {
    for (let round = 0; round < 5; round++) {
      const a = await newVariant();
      const b = await newVariant();

      const results = await Promise.allSettled([
        apply([receipt(a.id, 2), receipt(b.id, 2)]),
        apply([receipt(b.id, 3), receipt(a.id, 3)]),
      ]);

      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
      expect(await physical(a.id)).toBe(5);
      expect(await physical(b.id)).toBe(5);
    }
  });

  describe('cost batches', () => {
    const day = (n: number) => new Date(Date.UTC(2026, 0, n));
    const shares = (batches: { qty: number; unitCost: bigint }[]) =>
      batches.map((b) => [b.qty, b.unitCost]);

    it('creates one batch per receipt with its cost', async () => {
      const v = await newVariant();
      const [m] = await apply([receipt(v.id, 10, SHOP_A, 250n)]);

      const rows = await batchesOf(v.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        qtyReceived: 10,
        qtyRemaining: 10,
        unitCost: 250n,
        movementId: m.id,
        locationId: SHOP_A,
      });
      expect(shares(m.batches)).toEqual([[10, 250n]]);
    });

    it('consumes the oldest batch first and records a share per batch', async () => {
      const v = await newVariant();
      await apply([receipt(v.id, 3, SHOP_A, 100n, day(1))]);
      await apply([receipt(v.id, 5, SHOP_A, 200n, day(2))]);

      const [out] = await apply([sale(v.id, 5)]);

      expect(shares(out.batches)).toEqual([
        [3, 100n],
        [2, 200n],
      ]);
      const rows = await batchesOf(v.id);
      expect(rows.map((b) => b.qtyRemaining)).toEqual([0, 3]);
      const consumptions = await consumptionsOf(v.id);
      expect(consumptions).toHaveLength(2);
      expect(consumptions.every((c) => c.movementId === out.id)).toBe(true);
      expect(consumptions.map((c) => c.qty).sort((x, y) => x - y)).toEqual([
        2, 3,
      ]);
    });

    it('consumes a transfer_in with an older date before a younger receipt', async () => {
      const v = await newVariant();
      await apply([receipt(v.id, 2, SHOP_A, 300n, day(10))]);
      await apply(
        [
          {
            locationId: SHOP_A,
            variantId: v.id,
            type: 'transfer_in',
            qty: 2,
            batch: { unitCost: 50n, receivedAt: day(1) },
          },
        ],
        { type: 'stock_transfer', id: randomUUID() },
      );

      const [out] = await apply([sale(v.id, 3)]);

      expect(shares(out.batches)).toEqual([
        [2, 50n],
        [1, 300n],
      ]);
    });

    it('adds and consumes in one call', async () => {
      const v = await newVariant();
      await apply([receipt(v.id, 1, SHOP_A, 100n, day(1))]);

      const result = await apply(
        [
          {
            locationId: SHOP_A,
            variantId: v.id,
            type: 'return',
            qty: 2,
            batch: { unitCost: 70n, receivedAt: day(5) },
          },
          {
            locationId: SHOP_A,
            variantId: v.id,
            type: 'write_off',
            qty: -2,
          },
        ],
        { type: 'return', id: randomUUID() },
      );

      expect(shares(result[1].batches)).toEqual([
        [1, 100n],
        [1, 70n],
      ]);
      expect(await physical(v.id)).toBe(1);
      const rows = await batchesOf(v.id);
      expect(rows.map((b) => b.qtyRemaining)).toEqual([0, 1]);
    });

    it('leaves batches untouched when a sale is refused', async () => {
      const v = await newVariant();
      await apply([receipt(v.id, 2)]);

      await expect(apply([sale(v.id, 3)])).rejects.toBeInstanceOf(
        InsufficientStockException,
      );

      expect((await batchesOf(v.id)).map((b) => b.qtyRemaining)).toEqual([2]);
      expect(await consumptionsOf(v.id)).toHaveLength(0);
    });

    it('rejects an incoming line without a batch and writes nothing', async () => {
      const v = await newVariant();

      await expect(
        apply([
          { locationId: SHOP_A, variantId: v.id, type: 'receipt', qty: 1 },
        ]),
      ).rejects.toBeInstanceOf(Error);

      expect(await batchesOf(v.id)).toHaveLength(0);
      expect(await movementsOf(v.id)).toHaveLength(0);
      expect(await physical(v.id)).toBeUndefined();
    });
  });

  describe('read API', () => {
    it('lists stock and the ledger with SKU and product name, newest first', async () => {
      const first = await newVariant();
      const second = await newVariant();
      await apply([receipt(first.id, 4)]);
      await apply([receipt(second.id, 6)]);
      await apply([sale(first.id, 1)]);

      const stock = await as('owner')
        .get(`/locations/${SHOP_A}/stock?limit=200`)
        .expect(200);
      expect(stock.body.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            variantId: first.id,
            sku: first.sku,
            productId: first.productId,
            productName: first.name,
            physicalQty: 3,
            reservedQty: 0,
            availableQty: 3,
          }),
          expect.objectContaining({ variantId: second.id, physicalQty: 6 }),
        ]),
      );

      const ledgerPage = await as('owner')
        .get(`/locations/${SHOP_A}/stock/movements?limit=200`)
        .expect(200);
      const ours = ledgerPage.body.items.filter(
        (m: { variantId: string }) =>
          m.variantId === first.id || m.variantId === second.id,
      );
      expect(
        ours.map((m: { sku: string; qty: number }) => [m.sku, m.qty]),
      ).toEqual([
        [first.sku, -1],
        [second.sku, 6],
        [first.sku, 4],
      ]);
      expect(ours[0]).toMatchObject({
        productName: first.name,
        type: 'sale_pos',
        qtyAfter: 3,
        sourceType: 'order',
        userId: null,
      });

      const filtered = await as('owner')
        .get(`/locations/${SHOP_A}/stock/movements?variantId=${first.id}`)
        .expect(200);
      expect(filtered.body.items.map((m: { qty: number }) => m.qty)).toEqual([
        -1, 4,
      ]);
    });

    it('pages with a cursor', async () => {
      const v = await newVariant();
      for (const qty of [1, 2, 3]) await apply([receipt(v.id, qty)]);
      const url = `/locations/${SHOP_A}/stock/movements?variantId=${v.id}`;

      const page1 = await as('owner').get(`${url}&limit=2`).expect(200);
      expect(page1.body.items.map((m: { qty: number }) => m.qty)).toEqual([
        3, 2,
      ]);
      expect(page1.body.nextCursor).toEqual(expect.any(String));
      const page2 = await as('owner')
        .get(`${url}&limit=2&cursor=${page1.body.nextCursor}`)
        .expect(200);
      expect(page2.body.items.map((m: { qty: number }) => m.qty)).toEqual([1]);
      expect(page2.body.nextCursor).toBeNull();

      const stockUrl = `/locations/${SHOP_A}/stock`;
      const seen = new Set<string>();
      let cursor: string | null = null;
      do {
        const {
          body,
        }: {
          body: { items: { variantId: string }[]; nextCursor: string | null };
        } = await as('owner')
          .get(`${stockUrl}?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
          .expect(200);
        for (const item of body.items) {
          expect(seen.has(item.variantId)).toBe(false);
          seen.add(item.variantId);
        }
        cursor = body.nextCursor;
      } while (cursor);
      expect(seen.has(v.id)).toBe(true);
    });

    it('lets a florist read an own location only; courier and unknown ids fail', async () => {
      await as('florist').get(`/locations/${SHOP_A}/stock`).expect(200);
      await as('florist')
        .get(`/locations/${SHOP_A}/stock/movements`)
        .expect(200);
      await as('florist').get(`/locations/${SHOP_B}/stock`).expect(403);
      await as('florist')
        .get(`/locations/${SHOP_B}/stock/movements`)
        .expect(403);
      await as('courier').get(`/locations/${SHOP_A}/stock`).expect(403);
      await as('courier')
        .get(`/locations/${SHOP_A}/stock/movements`)
        .expect(403);
      await as('owner').get(`/locations/${randomUUID()}/stock`).expect(404);
      await as('owner')
        .get(`/locations/${randomUUID()}/stock/movements`)
        .expect(404);
      await as('owner').get(`/locations/${ARCHIVED}/stock`).expect(200);
      await request(app.getHttpServer())
        .get(`/locations/${SHOP_A}/stock`)
        .expect(401);
    });

    it('rejects malformed ids and paging', async () => {
      await as('owner').get('/locations/not-a-uuid/stock').expect(400);
      await as('owner')
        .get(`/locations/${SHOP_A}/stock/movements?variantId=nope`)
        .expect(400);
      await as('owner').get(`/locations/${SHOP_A}/stock?limit=0`).expect(400);
      await as('owner')
        .get(`/locations/${SHOP_A}/stock?cursor=nope`)
        .expect(400);
    });

    it('still shows a deleted variant with its SKU', async () => {
      const v = await newVariant();
      await apply([receipt(v.id, 2)]);
      await as('owner').delete(`/products/${v.productId}`).expect(204);

      const stock = await as('owner')
        .get(`/locations/${SHOP_A}/stock?limit=200`)
        .expect(200);
      expect(stock.body.items).toContainEqual(
        expect.objectContaining({
          variantId: v.id,
          sku: v.sku,
          productName: v.name,
        }),
      );
      const moves = await as('owner')
        .get(`/locations/${SHOP_A}/stock/movements?variantId=${v.id}`)
        .expect(200);
      expect(moves.body.items[0]).toMatchObject({
        sku: v.sku,
        productName: v.name,
      });
    });

    describe('GET /locations/:id/stock/batches', () => {
      type Item = {
        id: string;
        variantId: string;
        unitCost: string | null;
      };
      const day = (n: number) => new Date(Date.UTC(2026, 0, n));
      const url = () => `/locations/${SHOP_A}/stock/batches`;
      const walk = async (query: string) => {
        const ids: string[] = [];
        let cursor: string | null = null;
        do {
          const {
            body,
          }: { body: { items: Item[]; nextCursor: string | null } } = await as(
            'owner',
          )
            .get(`${url()}?${query}${cursor ? `&cursor=${cursor}` : ''}`)
            .expect(200);
          ids.push(...body.items.map((i) => i.id));
          cursor = body.nextCursor;
        } while (cursor);
        return ids;
      };

      it('lists open batches oldest first across variants', async () => {
        const a = await newVariant();
        const b = await newVariant();
        const src = { type: 'goods_receipt' as const, id: randomUUID() };
        await apply([receipt(a.id, 4, SHOP_A, 125n, day(3))], src);
        await apply([receipt(b.id, 2, SHOP_A, 999n, day(2))]);

        const { body } = await as('owner')
          .get(`${url()}?limit=200`)
          .expect(200);
        const mine = body.items.filter(
          (i: Item) => i.variantId === a.id || i.variantId === b.id,
        );
        expect(mine.map((i: Item) => i.variantId)).toEqual([b.id, a.id]);
        expect(mine[1]).toMatchObject({
          sku: a.sku,
          productName: a.name,
          receivedAt: day(3).toISOString(),
          qtyReceived: 4,
          qtyRemaining: 4,
          unitCost: '125',
          source: src,
        });
      });

      it('pages through every open batch, filters by variant, hides closed ones', async () => {
        const a = await newVariant();
        const b = await newVariant();
        await apply([receipt(a.id, 1, SHOP_A, 10n, day(1))]);
        await apply([receipt(b.id, 1, SHOP_A, 10n, day(2))]);
        await apply([receipt(a.id, 3, SHOP_A, 10n, day(3))]);
        await apply([sale(a.id, 1)]);
        const open = [...(await batchesOf(a.id)), ...(await batchesOf(b.id))];
        const openIds = open.filter((x) => x.qtyRemaining > 0).map((x) => x.id);
        const closedIds = open
          .filter((x) => x.qtyRemaining === 0)
          .map((x) => x.id);
        expect(closedIds).toHaveLength(1);

        const all = await walk('limit=1');
        expect(all).toEqual(expect.arrayContaining(openIds));
        expect(all).not.toContain(closedIds[0]);
        expect(new Set(all).size).toBe(all.length);

        const onlyA = await walk(`limit=1&variantId=${a.id}`);
        expect(onlyA).toEqual([open[1].id]);
      });

      it('accepts a batch closed between pages as a cursor', async () => {
        const v = await newVariant();
        await apply([receipt(v.id, 1, SHOP_A, 10n, day(1))]);
        await apply([receipt(v.id, 1, SHOP_A, 10n, day(2))]);
        const first = await as('owner')
          .get(`${url()}?variantId=${v.id}&limit=1`)
          .expect(200);
        await apply([sale(v.id, 1)]);

        const second = await as('owner')
          .get(
            `${url()}?variantId=${v.id}&limit=1&cursor=${first.body.nextCursor ?? first.body.items[0].id}`,
          )
          .expect(200);
        expect(second.body.items).toHaveLength(1);
        expect(second.body.items[0].id).not.toBe(first.body.items[0].id);
      });

      it('shows unit cost to owner and admin, null to florist', async () => {
        const v = await newVariant();
        await apply([receipt(v.id, 1, SHOP_A, 4200n)]);
        const q = `${url()}?variantId=${v.id}`;

        for (const who of ['owner', 'admin']) {
          const { body } = await as(who).get(q).expect(200);
          expect(body.items[0].unitCost).toBe('4200');
        }
        const { body } = await as('florist').get(q).expect(200);
        expect(body.items).toHaveLength(1);
        expect(body.items[0].unitCost).toBeNull();
      });

      it('guards access', async () => {
        await as('florist')
          .get(`/locations/${SHOP_B}/stock/batches`)
          .expect(403);
        await as('courier').get(url()).expect(403);
        await as('owner')
          .get(`/locations/${randomUUID()}/stock/batches`)
          .expect(404);
        await request(app.getHttpServer()).get(url()).expect(401);
        await as('owner').get(`${url()}?variantId=nope`).expect(400);
      });
    });
  });
});
