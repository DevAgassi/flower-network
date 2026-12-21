// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
// The specs share the database and run in parallel: every assertion is about
// the rows of the locations this spec creates (always requested with `locationId`).
import { randomUUID } from 'node:crypto';
import { ForbiddenException, type INestApplication } from '@nestjs/common';
import { OutboxRelay } from '@nestjs/outbox';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import type { App } from 'supertest/types.js';
import { AnalyticsDashboard } from '../src/analytics/analytics-dashboard.service.js';
import { AnalyticsRefresher } from '../src/analytics/analytics-refresher.service.js';
import {
  mvDailyLocationReturns,
  mvDailyLocationWaste,
  realtimeLocationSales,
} from '../src/analytics/analytics.schema.js';
import type { DashboardDto } from '../src/analytics/analytics.contract.js';
import { addDays } from '../src/analytics/dashboard-figures.js';
import { AppModule } from '../src/app.module.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import type { AuthenticatedUser } from '../src/identity/authenticated-user.js';
import { permissionsOf } from '../src/identity/permissions.js';
import { writeOffs } from '../src/inventory/inventory.schema.js';
import { returnAuthorizations } from '../src/orders/orders.schema.js';
import { settings } from '../src/settings/settings.schema.js';
import { FiscalWorld } from './fiscal-helpers.js';

/** The wall-clock reading of an instant in a time zone, as a UTC timestamp. */
function wallClock(at: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(new Date(at))
      .map((p) => [p.type, p.value]),
  );
  return Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
}

/** The UTC instant of the local midnight that starts `date` in `timeZone`. */
function localMidnight(date: string, timeZone: string): Date {
  const wall = Date.parse(`${date}T00:00:00Z`);
  let instant = wall - (wallClock(wall, timeZone) - wall);
  instant = wall - (wallClock(instant, timeZone) - instant);
  return new Date(instant);
}

describe('Analytics dashboard (e2e)', { timeout: 30_000 }, () => {
  let app: INestApplication<App>;
  let db: Database;
  let world: FiscalWorld;
  let refresher: AnalyticsRefresher;
  let dashboard: AnalyticsDashboard;
  let store: string;
  let other: string;
  let timeZone: string;
  let ownerId: string;
  let refund = { value: 0n, cost: 0n };
  const syntheticLocations: string[] = [];

  const get = (who: string, query = '') =>
    world.as(who).get(`/analytics/dashboard${query}`);

  const read = async (query: string): Promise<DashboardDto> =>
    (await get('owner', query).expect(200)).body as DashboardDto;

  /** Delivers outbox messages until the store's rollup holds `count` orders. */
  const awaitRollup = async (locationId: string, count: number) => {
    const relay = app.get(OutboxRelay);
    const orders = async () => {
      const rows = await db
        .select({ count: realtimeLocationSales.ordersCount })
        .from(realtimeLocationSales)
        .where(eq(realtimeLocationSales.locationId, locationId));
      return rows.reduce((n, r) => n + r.count, 0);
    };
    for (let i = 0; i < 50 && (await orders()) < count; i++) {
      await relay.runOnce();
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(await orders()).toBe(count);
  };

  const complete = async (number: string) => {
    for (const event of ['start_assembly', 'mark_ready', 'complete']) {
      await world
        .as('owner')
        .post(`/orders/${number}/transitions`, { event })
        .expect(200);
    }
  };

  const insertBucket = (locationId: string, bucketStart: Date) =>
    db.insert(realtimeLocationSales).values({
      bucketStart,
      locationId,
      channel: 'pos',
      ordersCount: 1,
      itemsQty: 1n,
      goodsRevenue: 1000n,
      shippingRevenue: 0n,
      cost: 100n,
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    refresher = app.get(AnalyticsRefresher);
    dashboard = app.get(AnalyticsDashboard);
    world = new FiscalWorld(app, db);
    store = await world.store('dash');
    other = await world.store('dash-other');
    ownerId = await world.staff('owner', 'owner');
    await world.staff('admin', 'admin');
    await world.staff('florist', 'florist', [store]);
    const [row] = await db.select({ zone: settings.timeZone }).from(settings);
    timeZone = row!.zone;

    // The main scenario: a counter sale and a completed online order, then
    // a received return (written off) and a posted write-off.
    await world.openShift('owner', store).expect(201);
    const flower = await world.variant(store, '3000');
    await world
      .sell('owner', store, [{ variantId: flower.id, qty: 2 }], '6000')
      .expect(201);
    const online = await world.onlineOrder(store, { price: '2000', qty: 2 });
    await complete(online.number);
    await awaitRollup(store, 2);

    const { body: ret } = await world
      .as('owner')
      .post('/returns', {
        orderNumber: online.number,
        reason: 'quality',
        items: [
          { orderItemId: online.orderItemId, qty: 1, decision: 'write_off' },
        ],
      })
      .expect(201);
    await world.as('owner').post(`/returns/${ret.id}/receive`).expect(200);
    const [authorization] = await db
      .select()
      .from(returnAuthorizations)
      .where(eq(returnAuthorizations.id, ret.id));
    refund = {
      value: authorization!.refundValue,
      cost: authorization!.totalCost ?? 0n,
    };

    const wasted = await world.variant(store, '1000');
    const { body: draft } = await world
      .as('owner')
      .post('/write-offs', {
        locationId: store,
        items: [{ variantId: wasted.id, qty: 3, reason: 'wilted' }],
      })
      .expect(201);
    await world.as('owner').post(`/write-offs/${draft.id}/post`).expect(200);

    expect((await refresher.refresh({ wait: true })).status).toBe('refreshed');
  });

  afterAll(async () => {
    if (!app) return;
    // Let a sale message still held by the relay land before its rows go.
    await app.get(OutboxRelay).runOnce();
    const locationIds = [store, other, ...syntheticLocations].filter(Boolean);
    if (locationIds.length) {
      await db
        .delete(writeOffs)
        .where(inArray(writeOffs.locationId, [store, other].filter(Boolean)));
      await world.cleanup();
      await db
        .delete(realtimeLocationSales)
        .where(inArray(realtimeLocationSales.locationId, locationIds));
    }
    await app.close();
  });

  describe('access', () => {
    it('is 401 without a session', async () => {
      await world.http().get('/analytics/dashboard').expect(401);
    });

    it('is 403 for a florist', async () => {
      await get('florist').expect(403);
    });

    it('is 200 for owner and admin', async () => {
      await get('owner', `?locationId=${store}`).expect(200);
      await get('admin', `?locationId=${store}`).expect(200);
    });

    it('is 400 for a bad date, from after to, and a period over 366 days', async () => {
      await get('owner', '?from=2026-13-01').expect(400);
      await get('owner', '?from=2026-03-02&to=2026-03-01').expect(400);
      await get('owner', '?from=2025-01-01&to=2026-01-02').expect(400);
      // Valid ISO dates PostgreSQL cannot hold (year 0, the day after 9999-12-31).
      await get('owner', '?to=9999-12-31').expect(400);
      await get('owner', '?from=0000-01-01&to=0000-12-31').expect(400);
      // 366 days is still allowed.
      await get('owner', `?from=2025-01-01&to=2026-01-01&locationId=${store}`)
        .expect(200)
        .then((res) => expect(res.body.days).toHaveLength(366));
    });

    it('limits a location-scoped user to their stores', async () => {
      const scoped: AuthenticatedUser = {
        id: ownerId,
        email: 'scoped@example.com',
        name: 'Scoped',
        role: 'owner',
        permissions: permissionsOf('owner'),
        locations: [store],
        locale: null,
      };
      await expect(
        dashboard.get(scoped, { locationId: other }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      const mine = await dashboard.get(scoped, {});
      const direct = await read(`?locationId=${store}`);
      expect(mine.locations.map((l) => l.locationId)).toEqual([store]);
      expect(mine.totals).toEqual(direct.totals);

      // An upper-case id is the same store, not a foreign one.
      const upper = await dashboard.get(scoped, {
        locationId: store.toUpperCase(),
      });
      expect(upper.locations.map((l) => l.locationId)).toEqual([store]);
      expect(upper.totals).toEqual(direct.totals);

      const nothing: AuthenticatedUser = { ...scoped, locations: [] };
      const empty = await dashboard.get(nothing, {});
      expect(empty.locations).toEqual([]);
      expect(empty.totals.ordersCount).toBe(0);
    });
  });

  describe('period', () => {
    it('defaults to the last 30 days ending today in the network time zone', async () => {
      const body = await read(`?locationId=${store}`);
      expect(body.timeZone).toBe(timeZone);
      expect(body.to).toBe(body.today);
      expect(body.days).toHaveLength(30);
      expect(body.from).toBe(addDays(body.today, -29));
      expect(body.days[0]!.businessDate).toBe(body.from);
      expect(body.days.at(-1)!.businessDate).toBe(body.to);
      const todayLocal = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      // Differs only when the test runs across local midnight.
      expect([todayLocal, addDays(todayLocal, 1)]).toContain(body.today);
    });

    it('is all zeros for a store with no sales, with every day present', async () => {
      const body = await read(
        `?locationId=${other}&from=2026-01-01&to=2026-01-10`,
      );
      expect(body.days).toHaveLength(10);
      expect(body.totals.ordersCount).toBe(0);
      expect(body.totals.margin).toBe('0');
      expect(body.locations).toEqual([]);
      expect(body.topVariants).toEqual([]);
      expect(body.channels.map((c) => c.channel).sort()).toEqual([
        'online',
        'pos',
      ]);
    });

    it('assigns a sale to the business day of the network time zone', async () => {
      const location = randomUUID();
      syntheticLocations.push(location);
      const midnight = localMidnight('2026-06-15', timeZone);
      // The first bucket of the new local day and the last one of the old day.
      await insertBucket(location, midnight);
      await insertBucket(location, new Date(midnight.getTime() - 15 * 60_000));
      const body = await read(
        `?locationId=${location}&from=2026-06-14&to=2026-06-15`,
      );
      expect(body.days.map((d) => [d.businessDate, d.ordersCount])).toEqual([
        ['2026-06-14', 1],
        ['2026-06-15', 1],
      ]);
      if (timeZone === 'Europe/Kyiv') {
        // UTC+3 in June.
        expect(midnight.toISOString()).toBe('2026-06-14T21:00:00.000Z');
      }
    });
  });

  describe('figures', () => {
    it('shows a counter sale at once, without refreshing the views', async () => {
      await world.openShift('owner', other).expect(201);
      const flower = await world.variant(other, '5000');
      await world
        .sell('owner', other, [{ variantId: flower.id, qty: 1 }], '5000')
        .expect(201);
      await awaitRollup(other, 1);
      const body = await read(`?locationId=${other}`);
      const today = body.days.find((d) => d.businessDate === body.today)!;
      expect(today).toMatchObject({
        ordersCount: 1,
        itemsQty: 1,
        goodsRevenue: '5000',
        cost: '100',
      });
      expect(body.channels.find((c) => c.channel === 'pos')).toMatchObject({
        ordersCount: 1,
        goodsRevenue: '5000',
      });
    });

    it('adds up: totals are the sum of days, stores and channels', async () => {
      const body = await read(`?locationId=${store}`);
      expect(body.locations.map((l) => l.locationId)).toEqual([store]);
      const sum = (items: Record<string, unknown>[], key: string) =>
        items.reduce((n, item) => n + BigInt(item[key] as string | number), 0n);
      const keys = [
        'ordersCount',
        'itemsQty',
        'goodsRevenue',
        'shippingRevenue',
        'cost',
        'returnsCount',
        'returnedValue',
        'returnedCost',
        'wasteQty',
        'wasteCost',
        'netRevenue',
        'costOfSales',
        'margin',
      ] as const;
      for (const key of keys) {
        const total = BigInt(body.totals[key]);
        expect(sum(body.days, key)).toBe(total);
        expect(sum(body.locations, key)).toBe(total);
      }
      for (const key of [
        'ordersCount',
        'itemsQty',
        'goodsRevenue',
        'shippingRevenue',
        'cost',
      ] as const) {
        expect(sum(body.channels, key)).toBe(BigInt(body.totals[key]));
      }
      expect(body.totals).toMatchObject({
        ordersCount: 2,
        itemsQty: 4,
        goodsRevenue: '10000',
        cost: '400',
      });
      expect(body.channels.find((c) => c.channel === 'pos')).toMatchObject({
        ordersCount: 1,
        goodsRevenue: '6000',
      });
      expect(body.channels.find((c) => c.channel === 'online')).toMatchObject({
        ordersCount: 1,
        goodsRevenue: '4000',
      });
    });

    it('follows the formulas for net revenue, cost of sales and margin', async () => {
      const { totals } = await read(`?locationId=${store}`);
      const net = BigInt(totals.goodsRevenue) - BigInt(totals.returnedValue);
      const costOfSales = BigInt(totals.cost) - BigInt(totals.returnedCost);
      expect(BigInt(totals.netRevenue)).toBe(net);
      expect(BigInt(totals.costOfSales)).toBe(costOfSales);
      expect(BigInt(totals.margin)).toBe(net - costOfSales);
      expect(BigInt(totals.returnedValue)).toBe(refund.value);
      expect(BigInt(totals.returnedCost)).toBe(refund.cost);
    });

    it('matches the returns and waste views for the same store and dates', async () => {
      const body = await read(`?locationId=${store}`);
      const returns = await db
        .select({
          count: sql<string>`coalesce(sum(${mvDailyLocationReturns.returnsCount}), 0)::text`,
          value: sql<string>`coalesce(sum(${mvDailyLocationReturns.returnedValue}), 0)::text`,
          cost: sql<string>`coalesce(sum(${mvDailyLocationReturns.returnedCost}), 0)::text`,
        })
        .from(mvDailyLocationReturns)
        .where(eq(mvDailyLocationReturns.locationId, store));
      const waste = await db
        .select({
          qty: sql<string>`coalesce(sum(${mvDailyLocationWaste.qty}), 0)::text`,
          cost: sql<string>`coalesce(sum(${mvDailyLocationWaste.cost}), 0)::text`,
        })
        .from(mvDailyLocationWaste)
        .where(eq(mvDailyLocationWaste.locationId, store));
      expect(body.refreshedAt).not.toBeNull();
      expect(body.totals.returnsCount).toBe(Number(returns[0]!.count));
      expect(body.totals.returnedValue).toBe(returns[0]!.value);
      expect(body.totals.returnedCost).toBe(returns[0]!.cost);
      expect(body.totals.wasteQty).toBe(Number(waste[0]!.qty));
      expect(body.totals.wasteCost).toBe(waste[0]!.cost);
      expect(body.totals.returnsCount).toBe(1);
      // 3 wilted + 1 returned and written off, 100 a piece.
      expect(body.totals.wasteQty).toBe(4);
      expect(body.totals.wasteCost).toBe('400');
      expect(body.wasteReasons.map((r) => r.reason).sort()).toEqual([
        'returned',
        'wilted',
      ]);
      expect(body.topWasteVariants.length).toBeGreaterThan(0);
      expect(body.topVariants.length).toBeGreaterThan(0);
      expect(body.topVariants[0]!.productName).toEqual(expect.any(String));
    });
  });
});
