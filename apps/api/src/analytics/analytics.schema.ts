import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  integer,
  pgMaterializedView,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { orderChannel, returnReason } from '../orders/orders.schema.js';

/**
 * When each materialized view was last refreshed (ANL-01): one row per view,
 * upserted by `AnalyticsRefresher` in the refresh's own transaction. Dashboards
 * read it for "data as of HH:MM"; the freshness gauge and alerts read it too.
 */
export const analyticsViewRefreshes = pgTable(
  'analytics_view_refreshes',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** SQL name of the view, e.g. `mv_daily_location_sales`. */
    viewName: varchar('view_name', { length: 63 }).notNull(),
    refreshedAt: timestamp('refreshed_at', { withTimezone: true }).notNull(),
    durationMs: integer('duration_ms').notNull(),
  },
  (t) => [
    uniqueIndex('analytics_view_refreshes_view_name_unique').on(t.viewName),
    check('analytics_view_refreshes_duration_ms', sql`${t.durationMs} >= 0`),
  ],
);

export type AnalyticsViewRefresh = typeof analyticsViewRefreshes.$inferSelect;

/**
 * Real-time sales rollup (ANL-02): sales per 15-minute UTC bucket, location
 * and channel, incremented by `RealtimeSales` from `orders.sale-posted`. The
 * same figures as `mv_daily_location_sales`, without its refresh lag. Buckets
 * are in UTC so a time-zone change needs no rebuild: every current UTC offset
 * is a multiple of 15 minutes, so a bucket never straddles a local midnight,
 * and readers group buckets into business days with the network time zone.
 */
export const realtimeLocationSales = pgTable(
  'realtime_location_sales',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Start of the bucket: `date_bin('15 minutes', posted_at, '2000-01-01 UTC')`. */
    bucketStart: timestamp('bucket_start', { withTimezone: true }).notNull(),
    // No foreign key, like the views: derived data, checked by db:verify.
    locationId: uuid('location_id').notNull(),
    channel: orderChannel('channel').notNull(),
    ordersCount: integer('orders_count').notNull(),
    itemsQty: bigint('items_qty', { mode: 'bigint' }).notNull(),
    goodsRevenue: bigint('goods_revenue', { mode: 'bigint' }).notNull(),
    shippingRevenue: bigint('shipping_revenue', { mode: 'bigint' }).notNull(),
    cost: bigint('cost', { mode: 'bigint' }).notNull(),
  },
  (t) => [
    uniqueIndex('realtime_location_sales_bucket_unique').on(
      t.bucketStart,
      t.locationId,
      t.channel,
    ),
    check('realtime_location_sales_orders_count', sql`${t.ordersCount} > 0`),
  ],
);

export type RealtimeLocationSale = typeof realtimeLocationSales.$inferSelect;

// The views below are created by the custom migration `analytics_views`
// (`.existing()`: declared for typed reads only, drizzle-kit ignores them).

/** Sales per business day, location and channel; a sale counts on the day it is posted. */
export const mvDailyLocationSales = pgMaterializedView(
  'mv_daily_location_sales',
  {
    businessDate: date('business_date', { mode: 'string' }).notNull(),
    locationId: uuid('location_id').notNull(),
    channel: orderChannel('channel').notNull(),
    ordersCount: integer('orders_count').notNull(),
    itemsQty: bigint('items_qty', { mode: 'bigint' }).notNull(),
    goodsRevenue: bigint('goods_revenue', { mode: 'bigint' }).notNull(),
    shippingRevenue: bigint('shipping_revenue', { mode: 'bigint' }).notNull(),
    cost: bigint('cost', { mode: 'bigint' }).notNull(),
  },
).existing();

/** Sold lines per business day, location and variant; `variantId` null = custom bouquets. */
export const mvDailyVariantSales = pgMaterializedView(
  'mv_daily_variant_sales',
  {
    businessDate: date('business_date', { mode: 'string' }).notNull(),
    locationId: uuid('location_id').notNull(),
    variantId: uuid('variant_id'),
    ordersCount: integer('orders_count').notNull(),
    qty: bigint('qty', { mode: 'bigint' }).notNull(),
    lineTotal: bigint('line_total', { mode: 'bigint' }).notNull(),
    cost: bigint('cost', { mode: 'bigint' }).notNull(),
  },
).existing();

/** Received returns per business day of receipt, location and reason. */
export const mvDailyLocationReturns = pgMaterializedView(
  'mv_daily_location_returns',
  {
    businessDate: date('business_date', { mode: 'string' }).notNull(),
    locationId: uuid('location_id').notNull(),
    reason: returnReason('reason').notNull(),
    returnsCount: integer('returns_count').notNull(),
    returnedValue: bigint('returned_value', { mode: 'bigint' }).notNull(),
    returnedCost: bigint('returned_cost', { mode: 'bigint' }).notNull(),
  },
).existing();

/** Waste per business day, location, variant and reason (a write-off reason, `returned`, `transfer_loss` or `count_shortage`). */
export const mvDailyLocationWaste = pgMaterializedView(
  'mv_daily_location_waste',
  {
    businessDate: date('business_date', { mode: 'string' }).notNull(),
    locationId: uuid('location_id').notNull(),
    variantId: uuid('variant_id').notNull(),
    reason: text('reason').notNull(),
    qty: bigint('qty', { mode: 'bigint' }).notNull(),
    cost: bigint('cost', { mode: 'bigint' }).notNull(),
    qtyAgeHours: bigint('qty_age_hours', { mode: 'bigint' }).notNull(),
  },
).existing();

/** Every analytics view, in refresh order. */
export const ANALYTICS_VIEWS = [
  mvDailyLocationSales,
  mvDailyVariantSales,
  mvDailyLocationReturns,
  mvDailyLocationWaste,
] as const;

/** SQL names of the views: `analytics_view_refreshes.view_name` and metric label values. */
export const ANALYTICS_VIEW_NAMES = [
  'mv_daily_location_sales',
  'mv_daily_variant_sales',
  'mv_daily_location_returns',
  'mv_daily_location_waste',
] as const;

export type AnalyticsViewName = (typeof ANALYTICS_VIEW_NAMES)[number];
