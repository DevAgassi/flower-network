// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
// The specs share the database and run in parallel: every assertion is about
// the rows of the location this spec creates.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import pg from 'pg';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  ANALYTICS_REFRESH_LOCK,
  AnalyticsRefresher,
} from '../src/analytics/analytics-refresher.service.js';
import {
  ANALYTICS_VIEW_NAMES,
  analyticsViewRefreshes,
  mvDailyLocationReturns,
  mvDailyLocationSales,
  mvDailyLocationWaste,
  mvDailyVariantSales,
} from '../src/analytics/analytics.schema.js';
import { loadEnv } from '../src/config/env-files.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { writeOffs } from '../src/inventory/inventory.schema.js';
import {
  orderItems,
  orders,
  returnAuthorizations,
} from '../src/orders/orders.schema.js';
import { settings } from '../src/settings/settings.schema.js';
import { FiscalWorld } from './fiscal-helpers.js';

/** The local date of an instant in a time zone, as `YYYY-MM-DD`. */
const localDate = (at: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);

describe('Analytics views (e2e)', { timeout: 20_000 }, () => {
  let app: INestApplication<App>;
  let db: Database;
  let world: FiscalWorld;
  let refresher: AnalyticsRefresher;
  let store: string;
  let timeZone: string;
  const startedAt = new Date();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    refresher = app.get(AnalyticsRefresher);
    world = new FiscalWorld(app, db);
    store = await world.store('analytics');
    await world.staff('owner', 'owner');
    const [row] = await db.select({ zone: settings.timeZone }).from(settings);
    timeZone = row!.zone;
    const { body: shift } = await world.openShift('owner', store).expect(201);
    expect(shift.id).toBeDefined();
  });

  afterAll(async () => {
    if (!app) return;
    // Write-offs reference movements: they go first (their lines cascade).
    await db.delete(writeOffs).where(eq(writeOffs.locationId, store));
    await world.cleanup();
    await app.close();
  });

  const refresh = async () => {
    const result = await refresher.refresh({ wait: true });
    expect(result.status).toBe('refreshed');
  };

  const salesRows = () =>
    db
      .select()
      .from(mvDailyLocationSales)
      .where(eq(mvDailyLocationSales.locationId, store));

  const orderOf = async (number: string) => {
    const [order] = await db
      .select()
      .from(orders)
      .where(eq(orders.number, number));
    const items = await db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, order!.id));
    return { order: order!, items };
  };

  const complete = async (number: string) => {
    for (const event of ['start_assembly', 'mark_ready', 'complete']) {
      await world
        .as('owner')
        .post(`/orders/${number}/transitions`, { event })
        .expect(200);
    }
  };

  it('shows a counter sale per location and per variant', async () => {
    const flower = await world.variant(store, '3000');
    const { body } = await world
      .sell('owner', store, [{ variantId: flower.id, qty: 2 }], '6000')
      .expect(201);
    const { order, items } = await orderOf(body.number);
    await refresh();

    const rows = await salesRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      businessDate: localDate(new Date(), timeZone),
      channel: 'pos',
      ordersCount: 1,
      itemsQty: 2n,
      goodsRevenue: order.itemTotal + order.adjustmentTotal,
      shippingRevenue: order.shipmentTotal,
      cost: items.reduce((sum, item) => sum + (item.cost ?? 0n), 0n),
    });
    expect(rows[0]!.cost).toBe(200n);
    const variantRows = await db
      .select()
      .from(mvDailyVariantSales)
      .where(eq(mvDailyVariantSales.locationId, store));
    expect(variantRows).toHaveLength(1);
    expect(variantRows[0]).toMatchObject({
      variantId: flower.id,
      ordersCount: 1,
      qty: 2n,
      lineTotal: 6000n,
      cost: 200n,
    });
  });

  it('counts an online order only once it is posted (pickup complete)', async () => {
    const online = await world.onlineOrder(store, { price: '2000', qty: 1 });
    await refresh();
    expect((await salesRows()).filter((r) => r.channel === 'online')).toEqual(
      [],
    );

    await complete(online.number);
    await refresh();
    const rows = (await salesRows()).filter((r) => r.channel === 'online');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      ordersCount: 1,
      itemsQty: 1n,
      goodsRevenue: 2000n,
      cost: 100n,
    });
  });

  it('counts a sale posted at 23:30 UTC on its local date', async () => {
    const flower = await world.variant(store, '1000');
    const { body } = await world
      .sell('owner', store, [{ variantId: flower.id, qty: 1 }], '1000')
      .expect(201);
    const { order } = await orderOf(body.number);
    const at = new Date('2026-01-10T23:30:00Z');
    await db.execute(
      sql`update stock_movements set created_at = ${at}
          where source_type = 'order' and source_id = ${order.id}`,
    );
    await refresh();

    const expected = localDate(at, timeZone);
    // Europe/Kyiv is UTC+2 in January: the next date.
    if (timeZone === 'Europe/Kyiv') expect(expected).toBe('2026-01-11');
    const rows = (await salesRows()).filter((r) => r.businessDate === expected);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ordersCount: 1, goodsRevenue: 1000n });
  });

  it('shows a posted write-off with its reason, quantity and cost', async () => {
    const flower = await world.variant(store, '1000');
    const { body: draft } = await world
      .as('owner')
      .post('/write-offs', {
        locationId: store,
        items: [{ variantId: flower.id, qty: 3, reason: 'wilted' }],
      })
      .expect(201);
    await world.as('owner').post(`/write-offs/${draft.id}/post`).expect(200);
    const [document] = await db
      .select()
      .from(writeOffs)
      .where(eq(writeOffs.id, draft.id));
    await refresh();

    const rows = await db
      .select()
      .from(mvDailyLocationWaste)
      .where(eq(mvDailyLocationWaste.locationId, store));
    const wilted = rows.filter((r) => r.reason === 'wilted');
    expect(wilted).toHaveLength(1);
    expect(wilted[0]).toMatchObject({
      variantId: flower.id,
      qty: 3n,
      cost: document!.totalCost,
    });
    expect(wilted[0]!.cost).toBe(300n);
    expect(wilted[0]!.qtyAgeHours).toBeGreaterThanOrEqual(0n);
  });

  it('shows a received return, its written-off piece, and not an authorized one', async () => {
    const online = await world.onlineOrder(store, { price: '1000', qty: 2 });
    await complete(online.number);
    const returnOf = async (decision: string, reason: string) => {
      const { body } = await world
        .as('owner')
        .post('/returns', {
          orderNumber: online.number,
          reason,
          items: [{ orderItemId: online.orderItemId, qty: 1, decision }],
        })
        .expect(201);
      return body.id as string;
    };
    const received = await returnOf('write_off', 'quality');
    await world.as('owner').post(`/returns/${received}/receive`).expect(200);
    // Authorized, never received: another reason, so it would be its own row.
    await returnOf('restock', 'wrong_item');
    const [document] = await db
      .select()
      .from(returnAuthorizations)
      .where(eq(returnAuthorizations.id, received));
    await refresh();

    const returns = await db
      .select()
      .from(mvDailyLocationReturns)
      .where(eq(mvDailyLocationReturns.locationId, store));
    expect(returns).toHaveLength(1);
    expect(returns[0]).toMatchObject({
      reason: 'quality',
      returnsCount: 1,
      returnedValue: document!.refundValue,
      returnedCost: document!.totalCost,
    });
    expect(returns[0]!.returnedCost).toBe(100n);
    const waste = await db
      .select()
      .from(mvDailyLocationWaste)
      .where(eq(mvDailyLocationWaste.locationId, store));
    const returned = waste.filter((r) => r.reason === 'returned');
    expect(returned).toHaveLength(1);
    expect(returned[0]).toMatchObject({
      variantId: online.variantId,
      qty: 1n,
      cost: 100n,
    });
  });

  it('skips a scheduled refresh while another one holds the lock', async () => {
    const client = new pg.Client({ connectionString: loadEnv().DATABASE_URL });
    client.on('error', () => undefined);
    await client.connect();
    try {
      await client.query('begin');
      await client.query(
        'select pg_advisory_xact_lock(hashtextextended($1::text, 0))',
        [ANALYTICS_REFRESH_LOCK],
      );
      expect(await refresher.refresh({ wait: false })).toEqual({
        status: 'skipped',
      });
    } finally {
      await client.query('rollback').catch(() => undefined);
      await client.end();
    }
    expect((await refresher.refresh({ wait: false })).status).not.toBe(
      'failed',
    );
  });

  it('records when every view was refreshed', async () => {
    const result = await refresher.refresh({ wait: true });
    expect(result.status).toBe('refreshed');
    if (result.status !== 'refreshed') return;
    expect(result.views.map((v) => v.view)).toEqual([...ANALYTICS_VIEW_NAMES]);
    const rows = await db
      .select()
      .from(analyticsViewRefreshes)
      .where(
        inArray(analyticsViewRefreshes.viewName, [...ANALYTICS_VIEW_NAMES]),
      );
    expect(rows.map((r) => r.viewName).sort()).toEqual(
      [...ANALYTICS_VIEW_NAMES].sort(),
    );
    for (const row of rows) {
      expect(row.refreshedAt.getTime()).toBeGreaterThanOrEqual(
        startedAt.getTime(),
      );
      expect(row.durationMs).toBeGreaterThanOrEqual(0);
    }
  });
});
