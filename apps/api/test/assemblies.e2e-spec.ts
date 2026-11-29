// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, like, or } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  products,
  productVariants,
  variantComponents,
} from '../src/catalog/catalog.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import {
  assemblies,
  assemblyComponents,
  assemblyItems,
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

const OLD = '2026-01-01T00:00:00.000Z';
const FRESH = '2026-06-01T00:00:00.000Z';

interface ComponentBody {
  variantId: string;
  sku: string;
  productName: string;
  qtyPerKit: number;
  qty: number;
  movementId: string | null;
  cost: string | null;
  batches: {
    batchId: string;
    qty: number;
    receivedAt: string;
    unitCost: string | null;
  }[];
}

interface ItemBody {
  id: string;
  variantId: string;
  sku: string;
  productName: string;
  qty: number;
  movementId: string | null;
  batchId: string | null;
  unitCost: string | null;
  cost: string | null;
  components: ComponentBody[];
}

interface AssemblyBody {
  id: string;
  number: string;
  status: string;
  locationId: string;
  note: string | null;
  totalCost: string | null;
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

interface Variant {
  id: string;
  productId: string;
  sku: string;
  name: string;
}

describe('Assemblies (e2e)', () => {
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
    put: (url: string, body: object) =>
      withToken(who)(request(app.getHttpServer()).put(url).send(body)),
  });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-as-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    tokens[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  /** A product with its master variant. */
  const newVariant = async (label = 'Rose'): Promise<Variant> => {
    const id = unique();
    const { body } = await as('owner')
      .post('/products', {
        name: `${label} ${id}`,
        slug: id,
        sku: id.toUpperCase(),
      })
      .expect(201);
    return {
      id: body.variants[0].id as string,
      productId: body.id as string,
      sku: id.toUpperCase(),
      name: `${label} ${id}`,
    };
  };

  const compose = (
    kit: Variant,
    kitType: string,
    components: { variantId: string; qty: number }[],
  ) =>
    as('owner').put(
      `/products/${kit.productId}/variants/${kit.id}/composition`,
      { kitType, components },
    );

  /** A kit with the given components (`[component, pieces per bouquet]`). */
  const newKit = async (
    parts: [Variant, number][],
    kitType = 'stocked',
  ): Promise<Variant> => {
    const kit = await newVariant('Bouquet');
    await compose(
      kit,
      kitType,
      parts.map(([v, qty]) => ({ variantId: v.id, qty })),
    ).expect(200);
    return kit;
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

  const draft = async (
    items: { variantId: string; qty: number }[],
    extra: object = {},
    who = 'owner',
  ): Promise<AssemblyBody> =>
    (
      await as(who)
        .post('/assemblies', { locationId: SHOP_A, items, ...extra })
        .expect(201)
    ).body as AssemblyBody;
  const read = async (id: string): Promise<AssemblyBody> =>
    (await as('admin').get(`/assemblies/${id}`).expect(200))
      .body as AssemblyBody;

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
  const assemblyMovements = (assemblyId: string) =>
    db
      .select()
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.sourceType, 'assembly'),
          eq(stockMovements.sourceId, assemblyId),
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
    const locationIds = [SHOP_A, SHOP_B, ARCHIVED_SHOP];
    const assemblyIds = (
      await db
        .select({ id: assemblies.id })
        .from(assemblies)
        .where(inArray(assemblies.locationId, locationIds))
    ).map((a) => a.id);
    if (assemblyIds.length) {
      const itemIds = (
        await db
          .select({ id: assemblyItems.id })
          .from(assemblyItems)
          .where(inArray(assemblyItems.assemblyId, assemblyIds))
      ).map((i) => i.id);
      if (itemIds.length) {
        await db
          .delete(assemblyComponents)
          .where(inArray(assemblyComponents.assemblyItemId, itemIds));
      }
      await db
        .delete(assemblyItems)
        .where(inArray(assemblyItems.assemblyId, assemblyIds));
      await db.delete(assemblies).where(inArray(assemblies.id, assemblyIds));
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
      }
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ids));
      await db.delete(products).where(inArray(products.id, ids));
    }
    await app.close();
  });

  /** 3 roses + 2 ferns + 1 wrap per bouquet, with stock for 9 bouquets. */
  const stockedSetup = async () => {
    const [rose, fern, wrap] = [
      await newVariant('Rose'),
      await newVariant('Fern'),
      await newVariant('Wrap'),
    ];
    const kit = await newKit([
      [rose, 3],
      [fern, 2],
      [wrap, 1],
    ]);
    const roseBatches = [
      await stockUp(rose.id, 8, '100', OLD),
      await stockUp(rose.id, 20, '110', FRESH),
    ];
    await stockUp(fern.id, 20, '31');
    await stockUp(wrap.id, 10, '7');
    return { rose, fern, wrap, kit, roseBatches };
  };

  it('posts 4 bouquets: 3 consume and 1 produce movement, stock, batch cost and totals', async () => {
    const { rose, fern, wrap, kit, roseBatches } = await stockedSetup();

    const created = await draft([{ variantId: kit.id, qty: 4 }], {
      note: 'morning',
    });
    expect(created).toMatchObject({
      status: 'draft',
      locationId: SHOP_A,
      note: 'morning',
      totalCost: null,
      postedBy: null,
      postedAt: null,
    });
    expect(created.number).toMatch(/^AS-\d+$/);
    expect(created.items[0]).toMatchObject({
      sku: kit.sku,
      productName: kit.name,
      qty: 4,
      movementId: null,
      batchId: null,
      unitCost: null,
      cost: null,
    });

    const posted = (
      await as('owner').post(`/assemblies/${created.id}/post`).expect(200)
    ).body as AssemblyBody;
    expect(posted.status).toBe('posted');
    expect(posted.postedAt).not.toBeNull();
    // 8 x 100 + 4 x 110 roses, 8 x 31 ferns, 4 x 7 wrap
    expect(posted.totalCost).toBe(String(1240 + 248 + 28));
    const [item] = posted.items;
    expect(item.cost).toBe('1516');
    expect(item.unitCost).toBe('379');
    expect(item.components.map((c) => [c.sku, c.qtyPerKit, c.qty])).toEqual([
      [rose.sku, 3, 12],
      [fern.sku, 2, 8],
      [wrap.sku, 1, 4],
    ]);
    expect(item.components.map((c) => c.cost)).toEqual(['1240', '248', '28']);
    expect(item.components[0].batches).toEqual([
      expect.objectContaining({
        batchId: roseBatches[0],
        qty: 8,
        unitCost: '100',
      }),
      expect.objectContaining({
        batchId: roseBatches[1],
        qty: 4,
        unitCost: '110',
      }),
    ]);

    const movements = await assemblyMovements(created.id);
    expect(movements).toHaveLength(4);
    expect(movements.filter((m) => m.type === 'assembly_consume')).toHaveLength(
      3,
    );
    const produce = movements.filter((m) => m.type === 'assembly_produce');
    expect(produce).toHaveLength(1);
    expect(produce[0]).toMatchObject({ variantId: kit.id, qty: 4 });
    expect(item.movementId).toBe(produce[0].id);
    expect(
      item.components
        .map((c) => c.movementId)
        .sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(
      movements
        .filter((m) => m.type === 'assembly_consume')
        .map((m) => m.id)
        .sort((a, b) => String(a).localeCompare(String(b))),
    );

    expect(await physical(rose.id)).toBe(16);
    expect(await physical(fern.id)).toBe(12);
    expect(await physical(wrap.id)).toBe(6);
    expect(await physical(kit.id)).toBe(4);

    const [batch] = await db
      .select()
      .from(stockBatches)
      .where(eq(stockBatches.movementId, produce[0].id));
    expect(batch).toMatchObject({
      variantId: kit.id,
      locationId: SHOP_A,
      qtyReceived: 4,
      qtyRemaining: 4,
      unitCost: 379n,
    });
    expect(item.batchId).toBe(batch.id);
    // The bouquet's age starts at posting, not at its components' receipts.
    expect(batch.receivedAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it('answers 409 insufficient_stock listing the short components and writes nothing', async () => {
    const [rose, fern] = [await newVariant(), await newVariant()];
    const kit = await newKit([
      [rose, 3],
      [fern, 2],
    ]);
    await stockUp(rose.id, 5, '100');
    await stockUp(fern.id, 3, '100');
    const asm = await draft([{ variantId: kit.id, qty: 2 }]);

    const res = await as('owner')
      .post(`/assemblies/${asm.id}/post`)
      .expect(409);
    expect(res.body.code).toBe('insufficient_stock');
    expect(res.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          locationId: SHOP_A,
          variantId: rose.id,
          available: 5,
          requested: 6,
        }),
        expect.objectContaining({
          variantId: fern.id,
          available: 3,
          requested: 4,
        }),
      ]),
    );
    expect((await read(asm.id)).status).toBe('draft');
    expect(await assemblyMovements(asm.id)).toHaveLength(0);
    expect(await physical(rose.id)).toBe(5);
    expect(await physical(fern.id)).toBe(3);
    expect(await physical(kit.id)).toBeUndefined();
  });

  it('posts once: a repeat and parallel requests write the movements once', async () => {
    const { kit, rose } = await stockedSetup();
    const asm = await draft([{ variantId: kit.id, qty: 2 }]);

    const results = await Promise.all(
      [1, 2, 3].map(() => as('owner').post(`/assemblies/${asm.id}/post`)),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    const again = await as('owner')
      .post(`/assemblies/${asm.id}/post`)
      .expect(200);
    expect((again.body as AssemblyBody).totalCost).toBe(
      (results[0].body as AssemblyBody).totalCost,
    );
    expect(await assemblyMovements(asm.id)).toHaveLength(4);
    expect(await physical(rose.id)).toBe(28 - 6);
    expect(await physical(kit.id)).toBe(2);
  });

  it('cancels a draft; cancelling twice is a no-op; a cancelled or posted one is closed', async () => {
    const { kit } = await stockedSetup();
    const dropped = await draft([{ variantId: kit.id, qty: 1 }]);
    const cancelled = (
      await as('owner').post(`/assemblies/${dropped.id}/cancel`).expect(200)
    ).body as AssemblyBody;
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelledAt).not.toBeNull();
    const again = (
      await as('owner').post(`/assemblies/${dropped.id}/cancel`).expect(200)
    ).body as AssemblyBody;
    expect(again.cancelledAt).toBe(cancelled.cancelledAt);
    await as('owner').post(`/assemblies/${dropped.id}/post`).expect(409);
    await as('owner')
      .patch(`/assemblies/${dropped.id}`, { note: 'x' })
      .expect(409);

    const posted = await draft([{ variantId: kit.id, qty: 1 }]);
    await as('owner').post(`/assemblies/${posted.id}/post`).expect(200);
    await as('owner')
      .patch(`/assemblies/${posted.id}`, { note: 'late' })
      .expect(409);
    await as('owner').post(`/assemblies/${posted.id}/cancel`).expect(409);
    expect(await assemblyMovements(dropped.id)).toHaveLength(0);
  });

  it('rejects kits that are made to order, not a kit or an ordinary variant', async () => {
    const part = await newVariant();
    const made = await newKit([[part, 1]], 'made_to_order');
    const plain = await newVariant();
    const none = await newKit([[part, 1]]);
    await compose(none, 'none', []).expect(200);

    for (const v of [made, plain, none]) {
      const res = await as('owner')
        .post('/assemblies', {
          locationId: SHOP_A,
          items: [{ variantId: v.id, qty: 1 }],
        })
        .expect(400);
      expect(JSON.stringify(res.body)).toContain(v.id);
    }
    await as('owner')
      .post('/assemblies', {
        locationId: SHOP_A,
        items: [{ variantId: randomUUID(), qty: 1 }],
      })
      .expect(400);
  });

  it('validates the body: lines, quantities, duplicates, archived location', async () => {
    const { kit } = await stockedSetup();
    const post = (body: object) => as('owner').post('/assemblies', body);
    await post({ locationId: SHOP_A, items: [] }).expect(400);
    await post({
      locationId: SHOP_A,
      items: [{ variantId: kit.id, qty: 0 }],
    }).expect(400);
    await post({
      locationId: SHOP_A,
      items: [{ variantId: kit.id, qty: 1001 }],
    }).expect(400);
    await post({
      locationId: SHOP_A,
      items: [
        { variantId: kit.id, qty: 1 },
        { variantId: kit.id, qty: 2 },
      ],
    }).expect(400);
    await post({
      locationId: ARCHIVED_SHOP,
      items: [{ variantId: kit.id, qty: 1 }],
    }).expect(400);
    await as('owner')
      .post('/assemblies/' + randomUUID() + '/post')
      .expect(404);
  });

  it('changes a draft: items replaced, note cleared, empty body rejected', async () => {
    const { kit } = await stockedSetup();
    const asm = await draft([{ variantId: kit.id, qty: 1 }], { note: 'a' });
    const changed = (
      await as('owner')
        .patch(`/assemblies/${asm.id}`, {
          note: null,
          items: [{ variantId: kit.id, qty: 3 }],
        })
        .expect(200)
    ).body as AssemblyBody;
    expect(changed.note).toBeNull();
    expect(changed.items).toHaveLength(1);
    expect(changed.items[0].qty).toBe(3);
    await as('owner').patch(`/assemblies/${asm.id}`, {}).expect(400);
  });

  it('shows a preview of the current recipe on a draft', async () => {
    const { kit, rose, fern, wrap } = await stockedSetup();
    const asm = await draft([{ variantId: kit.id, qty: 4 }]);
    expect(asm.items[0].components).toEqual([
      expect.objectContaining({
        variantId: rose.id,
        sku: rose.sku,
        qtyPerKit: 3,
        qty: 12,
        movementId: null,
        cost: null,
        batches: [],
      }),
      expect.objectContaining({ variantId: fern.id, qtyPerKit: 2, qty: 8 }),
      expect.objectContaining({ variantId: wrap.id, qtyPerKit: 1, qty: 4 }),
    ]);
  });

  it('consumes the recipe as it is at posting, not at the draft', async () => {
    const { kit, rose, fern, wrap } = await stockedSetup();
    const asm = await draft([{ variantId: kit.id, qty: 2 }]);
    await compose(kit, 'stocked', [
      { variantId: rose.id, qty: 5 },
      { variantId: wrap.id, qty: 2 },
    ]).expect(200);

    const preview = await read(asm.id);
    expect(preview.items[0].components.map((c) => c.qty)).toEqual([10, 4]);

    const posted = (
      await as('owner').post(`/assemblies/${asm.id}/post`).expect(200)
    ).body as AssemblyBody;
    expect(
      posted.items[0].components.map((c) => [c.variantId, c.qtyPerKit, c.qty]),
    ).toEqual([
      [rose.id, 5, 10],
      [wrap.id, 2, 4],
    ]);
    expect(await physical(rose.id)).toBe(18);
    expect(await physical(fern.id)).toBe(20);
    expect(await physical(wrap.id)).toBe(6);
    expect(await assemblyMovements(asm.id)).toHaveLength(3);
  });

  it('refuses to post when the kit became made to order after the draft', async () => {
    const { kit, rose } = await stockedSetup();
    const asm = await draft([{ variantId: kit.id, qty: 1 }]);
    await compose(kit, 'made_to_order', [
      { variantId: rose.id, qty: 1 },
    ]).expect(200);
    await as('owner').post(`/assemblies/${asm.id}/post`).expect(400);
    expect((await read(asm.id)).status).toBe('draft');
    expect(await assemblyMovements(asm.id)).toHaveLength(0);
  });

  it('assembles several kits in one document, sharing a component', async () => {
    const [rose, fern] = [await newVariant(), await newVariant()];
    const [k1, k2] = [
      await newKit([[rose, 2]]),
      await newKit([
        [rose, 1],
        [fern, 1],
      ]),
    ];
    await stockUp(rose.id, 10, '100');
    await stockUp(fern.id, 10, '50');
    const asm = await draft([
      { variantId: k1.id, qty: 2 },
      { variantId: k2.id, qty: 3 },
    ]);
    const posted = (
      await as('owner').post(`/assemblies/${asm.id}/post`).expect(200)
    ).body as AssemblyBody;
    expect(posted.items.map((i) => [i.cost, i.unitCost])).toEqual([
      ['400', '200'],
      ['450', '150'],
    ]);
    expect(posted.totalCost).toBe('850');
    expect(await physical(rose.id)).toBe(3);
    expect(await physical(k1.id)).toBe(2);
    expect(await physical(k2.id)).toBe(3);
  });

  it('keeps the courier out and florists to their own location', async () => {
    const { kit } = await stockedSetup();
    const body = { locationId: SHOP_A, items: [{ variantId: kit.id, qty: 1 }] };
    await as('courier').post('/assemblies', body).expect(403);
    await as('courier').get('/assemblies').expect(403);
    await as(null).post('/assemblies', body).expect(401);

    await as('florist')
      .post('/assemblies', { ...body, locationId: SHOP_B })
      .expect(403);
    const own = await draft([{ variantId: kit.id, qty: 1 }], {}, 'florist');
    await as('florist').post(`/assemblies/${own.id}/post`).expect(200);
    await as('florist').post(`/assemblies/${own.id}/cancel`).expect(409);

    const elsewhere = (
      await as('owner')
        .post('/assemblies', { ...body, locationId: SHOP_B })
        .expect(201)
    ).body as AssemblyBody;
    await as('florist').get(`/assemblies/${elsewhere.id}`).expect(403);
    await as('florist').post(`/assemblies/${elsewhere.id}/post`).expect(403);
    await as('florist')
      .patch(`/assemblies/${elsewhere.id}`, { note: 'x' })
      .expect(403);
    await as('florist').post(`/assemblies/${elsewhere.id}/cancel`).expect(403);
    await as('florist').get(`/assemblies?locationId=${SHOP_B}`).expect(403);
    const listed = (await as('florist').get('/assemblies').expect(200))
      .body as Page;
    expect(listed.items.map((a) => a.id)).not.toContain(elsewhere.id);
  });

  it('hides costs from a florist and shows them to an admin', async () => {
    const { kit } = await stockedSetup();
    const asm = await draft([{ variantId: kit.id, qty: 2 }], {}, 'florist');
    const posted = (
      await as('florist').post(`/assemblies/${asm.id}/post`).expect(200)
    ).body as AssemblyBody;
    expect(posted.status).toBe('posted');
    expect(posted.totalCost).toBeNull();
    const [item] = posted.items;
    expect(item.cost).toBeNull();
    expect(item.unitCost).toBeNull();
    for (const c of item.components) {
      expect(c.cost).toBeNull();
      expect(c.qty).toBeGreaterThan(0);
      for (const b of c.batches) expect(b.unitCost).toBeNull();
    }
    const asFlorist = (
      await as('florist').get(`/assemblies/${asm.id}`).expect(200)
    ).body as AssemblyBody;
    expect(asFlorist.totalCost).toBeNull();

    const asAdmin = await read(asm.id);
    expect(asAdmin.totalCost).not.toBeNull();
    expect(asAdmin.items[0].components[0].cost).not.toBeNull();
    expect(asAdmin.items[0].components[0].batches[0].unitCost).not.toBeNull();
  });

  it('lists with filters and cursor pagination, without lines', async () => {
    const { kit } = await stockedSetup();
    const a = await draft([{ variantId: kit.id, qty: 1 }]);
    const b = await draft([{ variantId: kit.id, qty: 1 }]);
    await as('owner').post(`/assemblies/${b.id}/cancel`).expect(200);
    const c = await draft([{ variantId: kit.id, qty: 2 }]);

    const first = (
      await as('admin')
        .get(`/assemblies?locationId=${SHOP_A}&limit=2`)
        .expect(200)
    ).body as Page;
    expect(first.items.map((x) => x.id)).toEqual([c.id, b.id]);
    expect(first.items[0]).toMatchObject({ itemCount: 1 });
    expect(first.items[0]).not.toHaveProperty('items');
    expect(first.nextCursor).not.toBeNull();
    const second = (
      await as('admin')
        .get(
          `/assemblies?locationId=${SHOP_A}&limit=2&cursor=${first.nextCursor}`,
        )
        .expect(200)
    ).body as Page;
    expect(second.items[0].id).toBe(a.id);

    const drafts = (
      await as('admin')
        .get(`/assemblies?locationId=${SHOP_A}&status=draft&limit=100`)
        .expect(200)
    ).body as Page;
    expect(drafts.items.map((x) => x.id)).toContain(c.id);
    expect(drafts.items.map((x) => x.id)).not.toContain(b.id);
    await as('admin').get('/assemblies?status=bogus').expect(400);
  });
});
