import { Inject, Injectable } from '@nestjs/common';
import {
  type AnyColumn,
  type SQL,
  and,
  between,
  eq,
  gte,
  inArray,
  lt,
  sql,
} from 'drizzle-orm';
import { CatalogService } from '../catalog/catalog.service.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { assertLocationAccess } from '../identity/location-scope.js';
import { toMoney } from '../openapi/money.contract.js';
import { orderChannel } from '../orders/orders.schema.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  type DashboardDto,
  type DashboardQuery,
  TOP_VARIANTS_LIMIT,
  type WasteReason,
} from './analytics.contract.js';
import {
  analyticsViewRefreshes,
  mvDailyLocationReturns,
  mvDailyLocationWaste,
  mvDailyVariantSales,
  realtimeLocationSales,
} from './analytics.schema.js';
import {
  type FigureSums,
  addSums,
  averageAge,
  eachDate,
  emptySums,
  resolvePeriod,
  toFigures,
} from './dashboard-figures.js';

/** The views the dashboard reads; their oldest refresh is `refreshedAt`. */
const DASHBOARD_VIEWS = [
  'mv_daily_location_returns',
  'mv_daily_location_waste',
  'mv_daily_variant_sales',
] as const;

/** A `sum()` read as text, so it reaches JS as an exact bigint. */
function total(column: AnyColumn): SQL<string> {
  return sql<string>`coalesce(sum(${column}), 0)::text`;
}

/**
 * The owner dashboard (ANL-03). Sales come from the real-time rollup for the
 * whole period (the same figures as `mv_daily_location_sales` without the
 * refresh lag, so there is no seam between history and today); returns,
 * waste and the top lists from the views. Everything is read in one
 * `repeatable read` snapshot, so the parts add up.
 */
@Injectable()
export class AnalyticsDashboard {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly settings: SettingsService,
    private readonly catalog: CatalogService,
  ) {}

  /**
   * `400` for a bad period, `403` for a store the user may not access;
   * without `locationId` the figures cover the user's stores only.
   */
  async get(
    user: AuthenticatedUser,
    query: DashboardQuery,
  ): Promise<DashboardDto> {
    // Stored ids are lower case; `z.uuid()` also accepts upper case.
    const locationId = query.locationId?.toLowerCase();
    if (locationId) assertLocationAccess(user, locationId);
    const normalized = { ...query, locationId };
    return this.db.transaction((tx) => this.read(tx, user, normalized), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
  }

  private async read(
    tx: Transaction,
    user: AuthenticatedUser,
    query: DashboardQuery,
  ): Promise<DashboardDto> {
    const { timeZone, currency } = await this.settings.read(tx);
    const {
      rows: [{ today }],
    } = await tx.execute<{ today: string }>(
      sql`select (now() at time zone ${timeZone})::date::text as today`,
    );
    const { from, to } = resolvePeriod(query, today);

    const scope = (column: AnyColumn): SQL | undefined => {
      if (query.locationId) return eq(column, query.locationId);
      if (user.locations === 'all') return undefined;
      return user.locations.length
        ? inArray(column, [...user.locations])
        : sql`false`;
    };

    const days = new Map(eachDate(from, to).map((d) => [d, emptySums()]));
    const locations = new Map<string, FigureSums>();
    const channels = new Map(
      orderChannel.enumValues.map((c) => [c, emptySums()]),
    );
    const totals = emptySums();
    const add = (
      date: string,
      locationId: string,
      part: Partial<FigureSums>,
    ) => {
      const day = days.get(date);
      // A view row outside the period cannot happen (filtered by date);
      // guard anyway so a bad row never creates a day.
      if (!day) return;
      addSums(day, part);
      let location = locations.get(locationId);
      if (!location) {
        location = emptySums();
        locations.set(locationId, location);
      }
      addSums(location, part);
      addSums(totals, part);
    };

    // Sales: rollup buckets grouped into business days. The range is on
    // `bucket_start` (the UTC instants of the local midnights), so the
    // unique index serves it. Positional GROUP BY: the day expression holds
    // a parameter, and a repeated parameter would not match the select list.
    const r = realtimeLocationSales;
    const sales = await tx
      .select({
        businessDate: sql<string>`(${r.bucketStart} at time zone ${timeZone})::date::text`,
        locationId: r.locationId,
        channel: r.channel,
        ordersCount: total(r.ordersCount),
        itemsQty: total(r.itemsQty),
        goodsRevenue: total(r.goodsRevenue),
        shippingRevenue: total(r.shippingRevenue),
        cost: total(r.cost),
      })
      .from(r)
      .where(
        and(
          gte(
            r.bucketStart,
            sql`(${from}::date::timestamp at time zone ${timeZone})`,
          ),
          lt(
            r.bucketStart,
            sql`((${to}::date + 1)::timestamp at time zone ${timeZone})`,
          ),
          scope(r.locationId),
        ),
      )
      .groupBy(sql`1`, sql`2`, sql`3`);
    for (const row of sales) {
      const part = {
        ordersCount: BigInt(row.ordersCount),
        itemsQty: BigInt(row.itemsQty),
        goodsRevenue: BigInt(row.goodsRevenue),
        shippingRevenue: BigInt(row.shippingRevenue),
        cost: BigInt(row.cost),
      };
      add(row.businessDate, row.locationId, part);
      addSums(channels.get(row.channel)!, part);
    }

    const ret = mvDailyLocationReturns;
    const returns = await tx
      .select({
        businessDate: ret.businessDate,
        locationId: ret.locationId,
        returnsCount: total(ret.returnsCount),
        returnedValue: total(ret.returnedValue),
        returnedCost: total(ret.returnedCost),
      })
      .from(ret)
      .where(and(between(ret.businessDate, from, to), scope(ret.locationId)))
      .groupBy(ret.businessDate, ret.locationId);
    for (const row of returns) {
      add(row.businessDate, row.locationId, {
        returnsCount: BigInt(row.returnsCount),
        returnedValue: BigInt(row.returnedValue),
        returnedCost: BigInt(row.returnedCost),
      });
    }

    const w = mvDailyLocationWaste;
    const waste = await tx
      .select({
        businessDate: w.businessDate,
        locationId: w.locationId,
        reason: w.reason,
        qty: total(w.qty),
        cost: total(w.cost),
        qtyAgeHours: total(w.qtyAgeHours),
      })
      .from(w)
      .where(and(between(w.businessDate, from, to), scope(w.locationId)))
      .groupBy(w.businessDate, w.locationId, w.reason);
    const reasons = new Map<
      string,
      { qty: bigint; cost: bigint; ageHours: bigint }
    >();
    for (const row of waste) {
      const qty = BigInt(row.qty);
      const cost = BigInt(row.cost);
      add(row.businessDate, row.locationId, { wasteQty: qty, wasteCost: cost });
      const reason = reasons.get(row.reason) ?? {
        qty: 0n,
        cost: 0n,
        ageHours: 0n,
      };
      reason.qty += qty;
      reason.cost += cost;
      reason.ageHours += BigInt(row.qtyAgeHours);
      reasons.set(row.reason, reason);
    }

    const v = mvDailyVariantSales;
    const lineTotal = sql<string>`sum(${v.lineTotal})`;
    const topVariants = await tx
      .select({
        variantId: v.variantId,
        qty: total(v.qty),
        lineTotal: total(v.lineTotal),
        cost: total(v.cost),
      })
      .from(v)
      .where(and(between(v.businessDate, from, to), scope(v.locationId)))
      .groupBy(v.variantId)
      .orderBy(sql`${lineTotal} desc`, sql`${v.variantId} nulls first`)
      .limit(TOP_VARIANTS_LIMIT);

    const wasteCost = sql<string>`sum(${w.cost})`;
    const topWaste = await tx
      .select({
        variantId: w.variantId,
        qty: total(w.qty),
        cost: total(w.cost),
      })
      .from(w)
      .where(and(between(w.businessDate, from, to), scope(w.locationId)))
      .groupBy(w.variantId)
      .orderBy(sql`${wasteCost} desc`, w.variantId)
      .limit(TOP_VARIANTS_LIMIT);

    const [refresh] = await tx
      .select({
        oldest:
          sql<Date | null>`min(${analyticsViewRefreshes.refreshedAt})`.mapWith(
            analyticsViewRefreshes.refreshedAt,
          ),
        views: sql<number>`count(*)::int`,
      })
      .from(analyticsViewRefreshes)
      .where(inArray(analyticsViewRefreshes.viewName, [...DASHBOARD_VIEWS]));

    const names = await this.catalog.variantSummaries(
      [
        ...new Set(
          [...topVariants, ...topWaste]
            .map((row) => row.variantId)
            .filter((id) => id !== null),
        ),
      ],
      tx,
    );
    const variantRef = (variantId: string | null) => {
      const summary = variantId ? names.get(variantId) : undefined;
      return {
        variantId,
        sku: summary?.sku ?? null,
        productName: summary?.productName ?? null,
      };
    };

    return {
      from,
      to,
      today,
      timeZone,
      currency,
      // Null until every view the dashboard reads has been refreshed once.
      refreshedAt:
        refresh.views === DASHBOARD_VIEWS.length && refresh.oldest
          ? refresh.oldest.toISOString()
          : null,
      totals: toFigures(totals),
      days: [...days].map(([businessDate, sums]) => ({
        businessDate,
        ...toFigures(sums),
      })),
      locations: [...locations]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([locationId, sums]) => ({ locationId, ...toFigures(sums) })),
      channels: [...channels].map(([channel, sums]) => {
        const { ordersCount, itemsQty, goodsRevenue, shippingRevenue, cost } =
          toFigures(sums);
        return {
          channel,
          ordersCount,
          itemsQty,
          goodsRevenue,
          shippingRevenue,
          cost,
        };
      }),
      wasteReasons: [...reasons]
        .sort(([ra, a], [rb, b]) =>
          a.cost === b.cost ? (ra < rb ? -1 : 1) : a.cost > b.cost ? -1 : 1,
        )
        .map(([reason, sums]) => ({
          reason: reason as WasteReason,
          qty: Number(sums.qty),
          cost: toMoney(sums.cost),
          averageAgeHours: averageAge(sums.ageHours, sums.qty),
        })),
      topVariants: topVariants.map((row) => ({
        ...variantRef(row.variantId),
        qty: Number(row.qty),
        lineTotal: toMoney(BigInt(row.lineTotal)),
        cost: toMoney(BigInt(row.cost)),
      })),
      topWasteVariants: topWaste.map((row) => ({
        ...variantRef(row.variantId),
        qty: Number(row.qty),
        cost: toMoney(BigInt(row.cost)),
      })),
    };
  }
}
