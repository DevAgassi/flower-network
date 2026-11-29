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
  stockTransferItems,
  stockTransfers,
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
const NOV_1 = '2026-11-01T00:00:00.000Z';
const NOV_3 = '2026-11-03T00:00:00.000Z';

interface ItemBody {
  id: string;
  variantId: string;
  sku: string;
  productName: string;
  qtySent: number;
  qtyReceived: number | null;
  qtyLost: number | null;
  lossCost: string | null;
  outMovementId: string | null;
  batches: {
    batchId: string;
    qty: number;
    receivedAt: string;
    unitCost: string | null;
  }[];
}

interface TransferBody {
  id: string;
  number: string;
  status: string;
  fromLocationId: string;
  toLocationId: string;
  note: string | null;
  lossCost: string | null;
  createdBy: string;
  shippedBy: string | null;
  shippedAt: string | null;
  receivedBy: string | null;
  receivedAt: string | null;
  closedBy: string | null;
  closedAt: string | null;
  closeNote: string | null;
  cancelledAt: string | null;
  items: ItemBody[];
  [key: string]: unknown;
}

interface Page {
  items: { id: string; itemCount: number; [key: string]: unknown }[];
  nextCursor: string | null;
}

describe('Stock transfers (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let FROM: string;
  let TO: string;
  let THIRD: string;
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
  });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-tr-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    tokens[who] = (await app.get(SessionStore).create(user.id)).token;
    return user.id;
  };

  const newShop = async (suffix: string) => {
    const shop = await app.get(LocationsService).create({
      name: `${TAG} ${suffix}`,
      kind: 'store',
      address: 'Test street 1',
      latitude: 50.45,
      longitude: 30.52,
      hours: [],
    });
    extraLocationIds.push(shop.id);
    return shop.id;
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
    return { id: body.variants[0].id as string, sku: id.toUpperCase() };
  };

  /** Puts pieces on the shelf through a posted goods receipt; returns the batch id. */
  const stockUp = async (
    variantId: string,
    qty: number,
    unitCost: string,
    receivedAt: string,
    locationId = FROM,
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
  ): Promise<TransferBody> =>
    (
      await as(who)
        .post('/stock-transfers', {
          fromLocationId: FROM,
          toLocationId: TO,
          items,
          ...extra,
        })
        .expect(201)
    ).body as TransferBody;
  const ship = async (id: string, who = 'owner'): Promise<TransferBody> =>
    (await as(who).post(`/stock-transfers/${id}/ship`).expect(200))
      .body as TransferBody;
  const receive = async (
    id: string,
    items: { variantId: string; qtyReceived: number }[],
    who = 'owner',
  ): Promise<TransferBody> =>
    (
      await as(who)
        .post(`/stock-transfers/${id}/receive`, { items })
        .expect(200)
    ).body as TransferBody;
  const read = async (id: string, who = 'admin'): Promise<TransferBody> =>
    (await as(who).get(`/stock-transfers/${id}`).expect(200))
      .body as TransferBody;

  const physical = async (variantId: string, locationId: string) => {
    const [row] = await db
      .select()
      .from(locationStocks)
      .where(
        and(
          eq(locationStocks.variantId, variantId),
          eq(locationStocks.locationId, locationId),
        ),
      );
    return row?.physicalQty ?? 0;
  };
  const openQty = async (variantId: string, locationId: string) =>
    (
      await db
        .select({ q: stockBatches.qtyRemaining })
        .from(stockBatches)
        .where(
          and(
            eq(stockBatches.variantId, variantId),
            eq(stockBatches.locationId, locationId),
          ),
        )
    ).reduce((sum, b) => sum + b.q, 0);
  /** Open batch pieces must equal the physical stock at both ends. */
  const expectInvariants = async (variantId: string) => {
    for (const locationId of [FROM, TO]) {
      expect(await openQty(variantId, locationId)).toBe(
        await physical(variantId, locationId),
      );
    }
  };
  const movementsOf = async (variantId: string) =>
    (
      await db
        .select()
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.variantId, variantId),
            eq(stockMovements.sourceType, 'stock_transfer'),
          ),
        )
    ).sort((a, b) => a.id.localeCompare(b.id));
  const typesOf = async (variantId: string) =>
    (await movementsOf(variantId)).map((m) => m.type).sort();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);

    FROM = await newShop('from');
    TO = await newShop('to');
    THIRD = await newShop('third');

    await staff('owner', 'owner', []);
    await staff('admin', 'admin', []);
    await staff('floristFrom', 'florist', [FROM]);
    await staff('floristTo', 'florist', [TO]);
    await staff('floristThird', 'florist', [THIRD]);
    await staff('courier', 'courier', [FROM, TO]);
    const { body } = await as('owner')
      .post('/suppliers', {
        name: `${TAG} supplier`,
        taxId: Array.from({ length: 8 }, () => randomInt(10)).join(''),
      })
      .expect(201);
    SUPPLIER = body.id as string;
  });

  afterAll(async () => {
    const locationIds = extraLocationIds;
    const transferIds = (
      await db
        .select({ id: stockTransfers.id })
        .from(stockTransfers)
        .where(inArray(stockTransfers.fromLocationId, locationIds))
    ).map((t) => t.id);
    if (transferIds.length) {
      await db
        .delete(stockTransferItems)
        .where(inArray(stockTransferItems.transferId, transferIds));
      await db
        .delete(stockTransfers)
        .where(inArray(stockTransfers.id, transferIds));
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

  it('ships FIFO across two batches: sender down, shares on the line, receiver unchanged, in the shipped list', async () => {
    const v = await newVariant();
    const [b1, b2] = [
      await stockUp(v.id, 20, '3000', NOV_1),
      await stockUp(v.id, 30, '3200', NOV_3),
    ];
    const created = await draft([{ variantId: v.id, qty: 40 }], {
      note: 'van 1',
    });
    expect(created).toMatchObject({
      status: 'draft',
      fromLocationId: FROM,
      toLocationId: TO,
      note: 'van 1',
      lossCost: null,
      shippedAt: null,
    });
    expect(created.number).toMatch(/^TR-\d+$/);
    expect(created.items[0]).toMatchObject({
      sku: v.sku,
      qtySent: 40,
      qtyReceived: null,
      qtyLost: null,
      lossCost: null,
      outMovementId: null,
      batches: [],
    });
    expect(await physical(v.id, FROM)).toBe(50);

    const shipped = await ship(created.id);
    expect(shipped.status).toBe('shipped');
    expect(shipped.shippedAt).not.toBeNull();
    expect(shipped.shippedBy).toBe(shipped.createdBy);
    expect(shipped.items[0].outMovementId).not.toBeNull();
    expect(shipped.items[0].batches).toEqual([
      expect.objectContaining({ batchId: b1, qty: 20, unitCost: '3000' }),
      expect.objectContaining({ batchId: b2, qty: 20, unitCost: '3200' }),
    ]);
    expect(await physical(v.id, FROM)).toBe(10);
    expect(await physical(v.id, TO)).toBe(0);
    await expectInvariants(v.id);

    const page = (
      await as('owner')
        .get(`/stock-transfers?status=shipped&locationId=${TO}`)
        .expect(200)
    ).body as Page;
    expect(page.items.map((i) => i.id)).toContain(created.id);
    expect(page.items.find((i) => i.id === created.id)).toMatchObject({
      itemCount: 1,
      status: 'shipped',
    });
    expect(page.items.every((i) => i.status === 'shipped')).toBe(true);
  });

  it('keeps shipped pieces in no location stock while in transit', async () => {
    const v = await newVariant();
    await stockUp(v.id, 10, '100', NOV_1);
    const t = await draft([{ variantId: v.id, qty: 10 }]);
    await ship(t.id);

    for (const location of [FROM, TO]) {
      const { body } = await as('owner')
        .get(`/locations/${location}/stock?variantId=${v.id}`)
        .expect(200);
      const rows = (body.items as { variantId: string; physicalQty: number }[])
        .filter((i) => i.variantId === v.id)
        .map((i) => i.physicalQty);
      expect(rows.every((q) => q === 0)).toBe(true);
    }
    expect(await physical(v.id, FROM)).toBe(0);
    expect(await physical(v.id, TO)).toBe(0);
    await expectInvariants(v.id);
  });

  it('receives in full: closed at once, mirrored batches, transfer_in only', async () => {
    const v = await newVariant();
    await stockUp(v.id, 20, '3000', NOV_1);
    await stockUp(v.id, 30, '3200', NOV_3);
    const t = await draft([{ variantId: v.id, qty: 50 }]);
    await ship(t.id);

    const done = await receive(t.id, [{ variantId: v.id, qtyReceived: 50 }]);
    expect(done).toMatchObject({
      status: 'closed',
      lossCost: '0',
      receivedBy: expect.any(String),
      closedBy: done.receivedBy,
    });
    expect(done.receivedAt).not.toBeNull();
    expect(done.closedAt).not.toBeNull();
    expect(done.items[0]).toMatchObject({
      qtyReceived: 50,
      qtyLost: 0,
      lossCost: '0',
    });

    const { body } = await as('owner')
      .get(`/locations/${TO}/stock/batches?variantId=${v.id}`)
      .expect(200);
    expect(
      (
        body.items as {
          qtyRemaining: number;
          unitCost: string;
          receivedAt: string;
        }[]
      ).map((b) => [b.qtyRemaining, b.unitCost, b.receivedAt]),
    ).toEqual([
      [20, '3000', NOV_1],
      [30, '3200', NOV_3],
    ]);
    expect(await physical(v.id, FROM)).toBe(0);
    expect(await physical(v.id, TO)).toBe(50);
    expect(await typesOf(v.id)).toEqual([
      'transfer_in',
      'transfer_in',
      'transfer_out',
    ]);
    await expectInvariants(v.id);
  });

  it('receives with a shortfall: received, loss at the oldest cost, then closed by the owner only', async () => {
    const v = await newVariant();
    await stockUp(v.id, 20, '3000', NOV_1);
    await stockUp(v.id, 30, '3200', NOV_3);
    const own = await stockUp(v.id, 5, '100', OLD, TO);
    const t = await draft([{ variantId: v.id, qty: 50 }]);
    await ship(t.id);
    await expectInvariants(v.id);

    const got = await receive(t.id, [{ variantId: v.id, qtyReceived: 47 }]);
    expect(got.status).toBe('received');
    expect(got.closedAt).toBeNull();
    expect(got.lossCost).toBe('9000');
    expect(got.items[0]).toMatchObject({
      qtyReceived: 47,
      qtyLost: 3,
      lossCost: '9000',
    });
    expect(await physical(v.id, TO)).toBe(52);
    expect(
      await db
        .select({ q: stockBatches.qtyRemaining })
        .from(stockBatches)
        .where(eq(stockBatches.id, own)),
    ).toEqual([{ q: 5 }]);
    const { body } = await as('owner')
      .get(`/locations/${TO}/stock/batches?variantId=${v.id}`)
      .expect(200);
    expect(
      (body.items as { qtyRemaining: number; receivedAt: string }[]).map(
        (b) => [b.qtyRemaining, b.receivedAt],
      ),
    ).toEqual([
      [5, OLD],
      [17, NOV_1],
      [30, NOV_3],
    ]);
    expect(await typesOf(v.id)).toEqual([
      'transfer_in',
      'transfer_in',
      'transfer_loss',
      'transfer_out',
    ]);
    const loss = (await movementsOf(v.id)).find(
      (m) => m.type === 'transfer_loss',
    );
    expect(loss).toMatchObject({ qty: -3, locationId: TO });
    await expectInvariants(v.id);

    const queue = (
      await as('owner').get('/stock-transfers?status=received').expect(200)
    ).body as Page;
    expect(queue.items.map((i) => i.id)).toContain(t.id);

    await as('floristTo')
      .post(`/stock-transfers/${t.id}/close`, {})
      .expect(403);
    const closed = (
      await as('owner')
        .post(`/stock-transfers/${t.id}/close`, { note: '  counted twice ' })
        .expect(200)
    ).body as TransferBody;
    expect(closed).toMatchObject({
      status: 'closed',
      closeNote: 'counted twice',
    });
    expect(closed.closedBy).not.toBeNull();
    expect(await physical(v.id, TO)).toBe(52);
  });

  it('keeps batch and stock invariants at both ends after every step', async () => {
    const v = await newVariant();
    await stockUp(v.id, 7, '100', NOV_1);
    await stockUp(v.id, 9, '200', NOV_3);
    await stockUp(v.id, 4, '50', OLD, TO);
    await expectInvariants(v.id);
    const t = await draft([{ variantId: v.id, qty: 12 }]);
    await expectInvariants(v.id);
    await ship(t.id);
    await expectInvariants(v.id);
    await receive(t.id, [{ variantId: v.id, qtyReceived: 0 }]);
    await expectInvariants(v.id);
    expect(await physical(v.id, TO)).toBe(4);
    expect(await physical(v.id, FROM)).toBe(4);
  });

  it('answers 409 insufficient_stock when the sender holds less, writes nothing', async () => {
    const [a, b] = [await newVariant(), await newVariant()];
    await stockUp(a.id, 3, '100', NOV_1);
    await stockUp(b.id, 1, '100', NOV_1);
    const t = await draft([
      { variantId: a.id, qty: 2 },
      { variantId: b.id, qty: 5 },
    ]);

    const res = await as('owner')
      .post(`/stock-transfers/${t.id}/ship`)
      .expect(409);
    expect(res.body).toMatchObject({ code: 'insufficient_stock' });
    expect(await physical(a.id, FROM)).toBe(3);
    expect(await physical(b.id, FROM)).toBe(1);
    expect(await movementsOf(a.id)).toHaveLength(0);
    const after = await read(t.id);
    expect(after.status).toBe('draft');
    expect(after.items.every((i) => i.outMovementId === null)).toBe(true);
  });

  it('is idempotent: repeated ship, receive, cancel and close write nothing', async () => {
    const v = await newVariant();
    await stockUp(v.id, 10, '100', NOV_1);
    const t = await draft([{ variantId: v.id, qty: 10 }]);
    const first = await ship(t.id);
    const second = await ship(t.id);
    expect(second.shippedAt).toBe(first.shippedAt);
    expect(await movementsOf(v.id)).toHaveLength(1);

    const got = await receive(t.id, [{ variantId: v.id, qtyReceived: 8 }]);
    // The second body is different and wrong; it is ignored.
    const again = await receive(t.id, [{ variantId: v.id, qtyReceived: 10 }]);
    expect(again.status).toBe('received');
    expect(again.receivedAt).toBe(got.receivedAt);
    expect(again.items[0].qtyReceived).toBe(8);
    expect(await movementsOf(v.id)).toHaveLength(3);
    expect(await physical(v.id, TO)).toBe(8);

    const closed = (
      await as('owner').post(`/stock-transfers/${t.id}/close`, {}).expect(200)
    ).body as TransferBody;
    const closedAgain = (
      await as('owner')
        .post(`/stock-transfers/${t.id}/close`, { note: 'other' })
        .expect(200)
    ).body as TransferBody;
    expect(closedAgain.closedAt).toBe(closed.closedAt);
    expect(closedAgain.closeNote).toBeNull();
    // Shipping or receiving a closed transfer changes nothing either.
    expect((await ship(t.id)).status).toBe('closed');
    expect(await movementsOf(v.id)).toHaveLength(3);

    const w = await newVariant();
    const d = await draft([{ variantId: w.id, qty: 1 }]);
    const c1 = (
      await as('owner').post(`/stock-transfers/${d.id}/cancel`).expect(200)
    ).body as TransferBody;
    const c2 = (
      await as('owner').post(`/stock-transfers/${d.id}/cancel`).expect(200)
    ).body as TransferBody;
    expect(c1.status).toBe('cancelled');
    expect(c2.cancelledAt).toBe(c1.cancelledAt);
    await as('owner').post(`/stock-transfers/${d.id}/ship`).expect(409);
    await as('owner')
      .post(`/stock-transfers/${d.id}/receive`, {
        items: [{ variantId: w.id, qtyReceived: 0 }],
      })
      .expect(409);
    await as('owner').post(`/stock-transfers/${d.id}/close`, {}).expect(409);
  });

  it('writes the movements once when the same draft is shipped in parallel', async () => {
    const v = await newVariant();
    await stockUp(v.id, 10, '100', NOV_1);
    const t = await draft([{ variantId: v.id, qty: 6 }]);

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        as('owner').post(`/stock-transfers/${t.id}/ship`),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(await movementsOf(v.id)).toHaveLength(1);
    expect(await physical(v.id, FROM)).toBe(4);
    await expectInvariants(v.id);
  });

  it('limits every action to the right end of the route', async () => {
    const v = await newVariant();
    await stockUp(v.id, 10, '100', NOV_1);
    const body = {
      fromLocationId: FROM,
      toLocationId: TO,
      items: [{ variantId: v.id, qty: 5 }],
    };

    await as('floristTo').post('/stock-transfers', body).expect(403);
    await as('courier').post('/stock-transfers', body).expect(403);
    const t = await draft([{ variantId: v.id, qty: 5 }], {}, 'floristFrom');
    await as('floristTo').post(`/stock-transfers/${t.id}/ship`).expect(403);
    await as('floristTo').post(`/stock-transfers/${t.id}/cancel`).expect(403);
    await as('floristTo')
      .patch(`/stock-transfers/${t.id}`, { note: 'x' })
      .expect(403);
    await as('floristTo')
      .post(`/stock-transfers/${t.id}/receive`, {
        items: [{ variantId: v.id, qtyReceived: 5 }],
      })
      .expect(409);
    await as('courier').post(`/stock-transfers/${t.id}/ship`).expect(403);
    await as('floristThird').get(`/stock-transfers/${t.id}`).expect(403);
    await as('floristThird')
      .patch(`/stock-transfers/${t.id}`, { note: 'x' })
      .expect(403);

    await ship(t.id, 'floristFrom');
    const receiveBody = { items: [{ variantId: v.id, qtyReceived: 5 }] };
    await as('floristFrom')
      .post(`/stock-transfers/${t.id}/receive`, receiveBody)
      .expect(403);
    await as('floristThird')
      .post(`/stock-transfers/${t.id}/receive`, receiveBody)
      .expect(403);
    await as('courier')
      .post(`/stock-transfers/${t.id}/receive`, receiveBody)
      .expect(403);
    await as('floristTo').get(`/stock-transfers/${t.id}`).expect(200);
    await as('floristFrom').get(`/stock-transfers/${t.id}`).expect(200);
    await as('courier').get(`/stock-transfers/${t.id}`).expect(403);
    await as('floristThird')
      .get(`/stock-transfers?locationId=${FROM}`)
      .expect(403);
    const received = await receive(t.id, receiveBody.items, 'floristTo');
    expect(received.status).toBe('closed');

    for (const who of ['floristFrom', 'floristTo']) {
      const page = (await as(who).get('/stock-transfers').expect(200))
        .body as Page;
      expect(page.items.map((i) => i.id)).toContain(t.id);
    }
    const third = (await as('floristThird').get('/stock-transfers').expect(200))
      .body as Page;
    expect(third.items.map((i) => i.id)).not.toContain(t.id);
    const mine = (
      await as('floristTo').get(`/stock-transfers?locationId=${TO}`).expect(200)
    ).body as Page;
    expect(mine.items.map((i) => i.id)).toContain(t.id);
    await as('floristTo').get('/stock-transfers').expect(200);
    await as(null).get('/stock-transfers').expect(401);
  });

  it('refuses invalid transfers and states with 400 or 409', async () => {
    const v = await newVariant();
    await stockUp(v.id, 10, '100', NOV_1);
    const line = { variantId: v.id, qty: 2 };
    const post = (body: object) => as('owner').post('/stock-transfers', body);

    await post({
      fromLocationId: FROM,
      toLocationId: FROM,
      items: [line],
    }).expect(400);
    await post({ fromLocationId: FROM, toLocationId: TO, items: [] }).expect(
      400,
    );
    await post({
      fromLocationId: FROM,
      toLocationId: TO,
      items: [line, line],
    }).expect(400);
    await post({
      fromLocationId: FROM,
      toLocationId: TO,
      items: [{ variantId: randomUUID(), qty: 1 }],
    }).expect(400);
    await as('owner')
      .patch('/stock-transfers/' + randomUUID(), {})
      .expect(400);

    const archivedFrom = await newShop('archived-from');
    const archivedTo = await newShop('archived-to');
    const directory = app.get(LocationsService);
    await directory.update(archivedFrom, { status: 'archived' });
    await directory.update(archivedTo, { status: 'archived' });
    await post({
      fromLocationId: archivedFrom,
      toLocationId: TO,
      items: [line],
    }).expect(400);
    await post({
      fromLocationId: FROM,
      toLocationId: archivedTo,
      items: [line],
    }).expect(400);

    // A draft whose receiver was archived afterwards cannot ship.
    const late = await newShop('late');
    const stale = (
      await post({
        fromLocationId: FROM,
        toLocationId: late,
        items: [line],
      }).expect(201)
    ).body as TransferBody;
    await directory.update(late, { status: 'archived' });
    await as('owner').post(`/stock-transfers/${stale.id}/ship`).expect(400);
    expect((await read(stale.id)).status).toBe('draft');

    const t = await draft([{ variantId: v.id, qty: 4 }]);
    await as('owner')
      .post(`/stock-transfers/${t.id}/receive`, {
        items: [{ variantId: v.id, qtyReceived: 1 }],
      })
      .expect(409);
    await as('owner').post(`/stock-transfers/${t.id}/close`, {}).expect(409);
    await ship(t.id);

    const other = await newVariant();
    await as('owner')
      .post(`/stock-transfers/${t.id}/receive`, {
        items: [{ variantId: other.id, qtyReceived: 1 }],
      })
      .expect(400);
    await as('owner')
      .post(`/stock-transfers/${t.id}/receive`, {
        items: [
          { variantId: v.id, qtyReceived: 4 },
          { variantId: other.id, qtyReceived: 1 },
        ],
      })
      .expect(400);
    await as('owner')
      .post(`/stock-transfers/${t.id}/receive`, {
        items: [{ variantId: v.id, qtyReceived: 5 }],
      })
      .expect(400);
    await as('owner')
      .post(`/stock-transfers/${t.id}/receive`, { items: [] })
      .expect(400);
    await as('owner').post(`/stock-transfers/${t.id}/cancel`).expect(409);
    await as('owner')
      .patch(`/stock-transfers/${t.id}`, { note: 'late' })
      .expect(409);
    await as('owner').post(`/stock-transfers/${t.id}/close`, {}).expect(409);
    await as('owner').get(`/stock-transfers/${randomUUID()}`).expect(404);
    await as('owner').post(`/stock-transfers/${randomUUID()}/ship`).expect(404);
    expect(await physical(v.id, TO)).toBe(0);
  });

  it('changes a draft: note, clearing it, and replacing lines', async () => {
    const [a, b] = [await newVariant(), await newVariant()];
    const t = await draft([{ variantId: a.id, qty: 1 }], { note: 'first' });
    const cleared = (
      await as('owner')
        .patch(`/stock-transfers/${t.id}`, { note: null })
        .expect(200)
    ).body as TransferBody;
    expect(cleared.note).toBeNull();
    const replaced = (
      await as('owner')
        .patch(`/stock-transfers/${t.id}`, {
          items: [
            { variantId: b.id, qty: 3 },
            { variantId: a.id, qty: 2 },
          ],
          toLocationId: THIRD,
        })
        .expect(200)
    ).body as TransferBody;
    expect(replaced.toLocationId).toBe(THIRD);
    expect(replaced.items.map((i) => [i.variantId, i.qtySent])).toEqual([
      [b.id, 3],
      [a.id, 2],
    ]);
    await as('owner').patch(`/stock-transfers/${t.id}`, {}).expect(400);
    await as('owner')
      .patch(`/stock-transfers/${t.id}`, { toLocationId: FROM })
      .expect(400);
  });

  it('receives into a location archived after shipping', async () => {
    const v = await newVariant();
    await stockUp(v.id, 6, '100', NOV_1);
    const dest = await newShop('road');
    const t = (
      await as('owner')
        .post('/stock-transfers', {
          fromLocationId: FROM,
          toLocationId: dest,
          items: [{ variantId: v.id, qty: 6 }],
        })
        .expect(201)
    ).body as TransferBody;
    await ship(t.id);
    await app.get(LocationsService).update(dest, { status: 'archived' });

    const done = await receive(t.id, [{ variantId: v.id, qtyReceived: 6 }]);
    expect(done.status).toBe('closed');
    expect(await physical(v.id, dest)).toBe(6);
  });

  it('hides costs from a florist and shows them to the owner', async () => {
    const v = await newVariant();
    await stockUp(v.id, 10, '3000', NOV_1);
    const t = await draft([{ variantId: v.id, qty: 10 }]);
    await ship(t.id);
    await receive(t.id, [{ variantId: v.id, qtyReceived: 9 }]);

    const florist = await read(t.id, 'floristTo');
    expect(florist.lossCost).toBeNull();
    expect(florist.items[0].lossCost).toBeNull();
    expect(florist.items[0].qtyLost).toBe(1);
    expect(florist.items[0].batches).toHaveLength(1);
    expect(florist.items[0].batches[0]).toMatchObject({ qty: 10 });
    expect(florist.items[0].batches[0].unitCost).toBeNull();

    const owner = await read(t.id, 'owner');
    expect(owner.lossCost).toBe('3000');
    expect(owner.items[0].lossCost).toBe('3000');
    expect(owner.items[0].batches[0].unitCost).toBe('3000');

    const list = (await as('floristTo').get('/stock-transfers').expect(200))
      .body as Page;
    const row = list.items.find((i) => i.id === t.id);
    expect(row?.lossCost).toBeNull();
    const ownerList = (await as('owner').get('/stock-transfers').expect(200))
      .body as Page;
    expect(ownerList.items.find((i) => i.id === t.id)?.lossCost).toBe('3000');
  });
});
