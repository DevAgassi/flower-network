---
title: Analytics
module: analytics
kind: overview
audience: [developer]
---

# Analytics

Sales, returns and waste per store and per day, read from materialized views instead of the live tables, plus a real-time sales rollup for "today". The owner dashboard (ANL-03) reads them through `GET /analytics/dashboard`; ANL-01 builds the views and keeps them current, ANL-02 keeps the rollup current from the outbox.

Roadmap: ANL-01 ([#76](https://github.com/DevAgassi/flower-network/issues/76)), ANL-02 ([#77](https://github.com/DevAgassi/flower-network/issues/77)), ANL-03 ([#78](https://github.com/DevAgassi/flower-network/issues/78)) in [ROADMAP.md](../../../ROADMAP.md) · Design: [Analytics](../../architecture.md#analytics)

## Pieces

| Piece                                                        | Code                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Four views, `analytics_view_refreshes`                       | [`analytics.schema.ts`](../../../apps/api/src/analytics/analytics.schema.ts), migration `0049_analytics_views.sql`                                                                                                                                                                                                                                         |
| `AnalyticsRefresher` (cron, lock, metrics)                   | [`analytics-refresher.service.ts`](../../../apps/api/src/analytics/analytics-refresher.service.ts), [`analytics.module.ts`](../../../apps/api/src/analytics/analytics.module.ts)                                                                                                                                                                           |
| `db:verify` checks                                           | [`analytics-checks.ts`](../../../apps/api/src/analytics/analytics-checks.ts)                                                                                                                                                                                                                                                                               |
| `realtime_location_sales`, `RealtimeSales` (outbox consumer) | [`realtime-sales.service.ts`](../../../apps/api/src/analytics/realtime-sales.service.ts), [`analytics.schema.ts`](../../../apps/api/src/analytics/analytics.schema.ts), migration `0050_realtime_location_sales.sql`                                                                                                                                       |
| Dashboard endpoint, `AnalyticsDashboard`                     | [`analytics.controller.ts`](../../../apps/api/src/analytics/analytics.controller.ts), [`analytics.contract.ts`](../../../apps/api/src/analytics/analytics.contract.ts), [`analytics-dashboard.service.ts`](../../../apps/api/src/analytics/analytics-dashboard.service.ts), [`dashboard-figures.ts`](../../../apps/api/src/analytics/dashboard-figures.ts) |
| Admin screen `/analytics`                                    | [`analytics.tsx`](../../../apps/admin/src/routes/_app/_authed/analytics.tsx), [`analytics.functions.ts`](../../../apps/admin/src/server/analytics.functions.ts), [`period.ts`](../../../apps/admin/src/analytics/period.ts); guide: [Owner dashboard](guides/owner-dashboard.md)                                                                           |
| Prometheus alerts                                            | [`analytics.yml`](../../../infra/prometheus/rules/analytics.yml)                                                                                                                                                                                                                                                                                           |

## Exception to module isolation

The views read the tables of other modules (`orders`, `order_items`, `stock_movements`, `return_authorizations`, `write_off_items`, the batch tables, `settings`), read-only. This is the one documented exception to "modules never query each other's tables" ([Architecture](../../architecture.md#analytics)). No other code reads or writes the views.

## The views

All keys are unique indexes (required by `REFRESH ... CONCURRENTLY`). Money is `bigint` minor units of the network currency.

- **`mv_daily_location_sales`**: key `business_date`, `location_id`, `channel`. Columns: `orders_count`, `items_qty`, `goods_revenue` (`item_total + adjustment_total`), `shipping_revenue` (`shipment_total`), `cost` (sum of `order_items.cost`).
- **`mv_daily_variant_sales`**: key `business_date`, `location_id`, `variant_id` (nulls not distinct). Columns: `orders_count`, `qty`, `line_total`, `cost`. `line_total` is the line after its own discounts and **before order-level ones**; the location view holds the exact goods revenue. Custom bouquets have no variant: they are the row with a null `variant_id`.
- **`mv_daily_location_returns`**: key `business_date`, `location_id`, `reason`. Columns: `returns_count`, `returned_value` (sum of `refund_value`), `returned_cost` (sum of `total_cost`). Received returns only.
- **`mv_daily_location_waste`**: key `business_date`, `location_id`, `variant_id`, `reason`. Columns: `qty`, `cost`, `qty_age_hours` (pieces times whole hours since the batch was received; average age = `qty_age_hours / qty`).

## Rules

- **Business day:** the local date in the network time zone (`settings.time_zone`), read at refresh time. A time-zone change regroups the whole history at the next refresh.
- **A sale counts on the day it is posted:** the first `sale_online` or `sale_pos` movement of the order (pickup `complete`, courier `dispatch`, a counter sale at once). That is when the goods leave the store and the FIFO cost is known. Placed, cancelled and expired orders never appear.
- **A return counts on the day it is received.** An authorized return does not appear.
- **Waste** is every piece that left stock without a sale. Reasons: the write-off reasons, `returned` (a returned piece that is written off), `transfer_loss` (at the receiver) and `count_shortage`. Cost and age come from the consumed batch shares (`stock_batch_consumptions` and `stock_batches`), so they equal the documents' own costs.

## Dashboard formulas

- net revenue = `goods_revenue` − `returned_value`
- cost of sales = `cost` − `returned_cost`
- margin = net revenue − cost of sales

A returned piece that is written off shows as waste with reason `returned`, so nothing is counted twice.

## Refresh

`AnalyticsRefresher` runs every 10 minutes in the process where `OUTBOX_RELAY=on`, like the other sweeps.

- One `repeatable read` transaction refreshes all four views with `REFRESH MATERIALIZED VIEW CONCURRENTLY`: readers are never blocked and the views share one snapshot.
- An advisory lock keeps two instances from refreshing at once. The scheduled run skips (`skipped`); an explicit run (`refresh({ wait: true })`, used by the seed) waits.
- A waiting run does not block on the lock inside its transaction: a `repeatable read` snapshot is taken before the wait and would be older than the caller's writes. It polls a try-lock, each attempt in a fresh transaction (see the [journal](journal.md)). The wait gives up after 10 minutes.
- Statement timeout of 5 minutes per statement, i.e. per view; a refresh that hits it fails and is logged.
- The views are created `WITH DATA` by the migration, so they are readable at once and no startup run is needed.
- Freshness: table `analytics_view_refreshes`, one row per view (`view_name`, `refreshed_at`, `duration_ms`). `refreshed_at` is the start of the refresh transaction, i.e. the snapshot the view was built from, so "data as of" is never later than the data.

## Metrics and alerts

- `analytics_view_refreshes_total{result}`: runs by `refreshed`, `skipped`, `failed`
- `analytics_view_refresh_duration_seconds{view}`: histogram of one view's refresh time
- `analytics_views_last_refresh_timestamp_seconds{view}`: when each view was last refreshed; only where `OUTBOX_RELAY=on`, read from `analytics_view_refreshes` on scrape (keeps the last values if the database cannot be read)

Alerts ([`analytics.yml`](../../../infra/prometheus/rules/analytics.yml)): `AnalyticsViewsStale` (warning: the oldest view is over 1 hour old) and `AnalyticsViewsMissing` (warning: no refresh time is exported for 1 hour). Metric list: [Observability](../platform/observability.md).

## Real-time rollup

The views are at most 10 minutes old. For "today" the rollup `realtime_location_sales` is updated within seconds of a sale, from the outbox (ANL-02).

- **Table:** `bucket_start` (`timestamptz`, a 15-minute UTC bucket), `location_id`, `channel`, `orders_count` (above 0), `items_qty`, `goods_revenue`, `shipping_revenue`, `cost`. Unique on `bucket_start`, `location_id`, `channel`. The figures mean the same as in `mv_daily_location_sales`. `location_id` has no foreign key on purpose: like the views, it is derived data checked by `db:verify`, and it avoids a cleanup race in the e2e tests.
- **Message `orders.sale-posted`** (`ORDER_SALE_POSTED_TOPIC` in [`order-events.ts`](../../../apps/api/src/orders/order-events.ts)): added by `OrderTransitions.publishSale` in the transaction that posts the sale (counter `sell`, courier `dispatch`, pickup `complete`), for both channels. Nothing is sent when the order consumed no stock. Key: the order id. Payload: `orderId`, `locationId`, `channel`, `postedAt` (the transaction's `now()`, equal to the `created_at` of the sale movements, ISO with microseconds), `itemsQty`, `goodsRevenue`, `shippingRevenue`, `cost` (sum of `order_items.cost` after the FIFO costs). `orders.state-changed` stays online-only.
- **Consumer `RealtimeSales`** (name `analytics.realtime-sales`, permanent): in one `ctx.processInTransaction` it upserts an increment into the bucket of `postedAt`. A redelivered message is skipped by the inbox, and concurrent messages of one bucket serialize on the row lock.
- **Bucket rule:** `date_bin('15 minutes', posted_at, '2000-01-01 00:00 UTC')`. A reader groups buckets into business days with `settings.time_zone`. UTC buckets mean a time-zone change needs no rebuild, because every current UTC offset is a multiple of 15 minutes. A rollup keyed by local date would have to be rebuilt.
- **Rebuild:** `rebuildFromDocuments(tx)` replaces the rollup from the documents, with the views' grouping. It is for the seed only: the seed discards `orders.sale-posted` (`DISCARDED_TOPICS` in [`seed.module.ts`](../../../apps/api/src/seed/seed.module.ts)) and runs the rebuild after backdating, before the views refresh (log line `Realtime sales rollup: N rows`). With live traffic it would count waiting messages twice, so no other code calls it. There is no backfill migration: no production data exists yet, and a development database gets the rollup with `pnpm db:seed --reset`.
- **Check:** `analytics_realtime_sales_match_views` (below).
- Returns and waste are not real time: they stay in the views.

## Read API

`GET /analytics/dashboard`, tag `analytics`, session only. Permission `analytics:read` (owner, admin; not florist, courier).

- **Query:** `from` and `to` are business dates (`YYYY-MM-DD`, inclusive); default is the 30 days ending today in `settings.time_zone`. `locationId` limits the answer to one store (compared in lower case). At most 366 days.
- **Errors:** 400 for a bad date, a date outside 2000-01-01..2099-12-31 (valid ISO dates such as year 0 would fail in PostgreSQL), `from` after `to` or a period over 366 days; 403 for a store outside the user's scope. Without `locationId` the answer covers only the stores the user may access.
- **Response:** `from`, `to`, `today`, `timeZone`, `currency`, `refreshedAt`, `totals`, `days` (every day of the period, zero-filled), `locations`, `channels` (both channels always), `wasteReasons` (`qty`, `cost`, `averageAgeHours` rounded half up to one decimal), `topVariants` (10 by line total, before order-level discounts; `variantId` null is the custom bouquets) and `topWasteVariants` (10 by waste cost).
- **Formulas:** net revenue = goods revenue − returned value; cost of sales = cost − returned cost; margin = net revenue − cost of sales. Shipping revenue and waste are shown apart, so the margin is before shipping and before waste.
- **Sources:** sales come from the rollup `realtime_location_sales` for the whole period, not only today. Returns, waste and the top lists come from the views. `refreshedAt` is the oldest refresh time of `mv_daily_location_returns`, `mv_daily_location_waste` and `mv_daily_variant_sales`; it is null until all three were refreshed once. Everything is read in one repeatable-read, read-only transaction. Variant names come from `CatalogService.variantSummaries` (`AnalyticsModule` imports `CatalogModule`).
- **Why the rollup for the whole period:** joining the views (history) with the rollup (today) needs a cut-off, and a sale whose transaction started before midnight but committed after a refresh would fall into neither part. The reader groups buckets into business days with `(bucket_start AT TIME ZONE tz)::date` and selects `bucket_start` between the UTC instants of the local midnights.
- **Admin screen:** `/analytics`, the menu item right after Home. Filters are URL search params (`from`, `to`, `locationId`); presets today, last 7 days, last 30 days and this month are computed from the API's `today`; the store list includes archived stores. It shows KPI cards (net revenue, margin and margin %, cost of sales, orders, waste cost and pieces), the note "Sales are live. Returns and waste as of …", a refresh button, charts (ANL-04) and, below them, tables by day, store and channel, waste by reason, top variants and top waste.
- **Charts:** [`analytics-charts.tsx`](../../../apps/admin/src/components/charts/analytics-charts.tsx) draws the figures of the same response with Recharts: lines by day (net revenue, margin, waste cost), bars by store, a donut of the channels, bars of the top variants, top waste and waste reasons. A chart row holds coordinates (`values`) and exact texts (`texts`) apart: money becomes a `number` only to place a point, and tooltips show the original amount. The line, bar and donut components in the same folder know nothing about analytics and serve other pages too.

## Data checks

`pnpm db:verify` runs five `analytics_*` checks ([`analytics-checks.ts`](../../../apps/api/src/analytics/analytics-checks.ts)) that compare the views with the documents: `analytics_sales_match_orders`, `analytics_variant_sales_match_location_sales`, `analytics_returns_match_documents`, `analytics_waste_matches_documents`, and `analytics_realtime_sales_match_views` (the rollup grouped by business day equals `mv_daily_location_sales`; it holds when the outbox is drained, a waiting `orders.sale-posted` message counts as a difference). Refreshing writes, but `db:verify` is read-only: it refreshes the views (a plain `REFRESH`) inside a transaction that it rolls back, and runs the checks in it. Given a `Transaction`, the same is a savepoint. A plain `REFRESH` holds an exclusive lock on each view until the rollback, so on a live database readers and the scheduled refresh wait for `db:verify` to finish (seconds on the demo data). The list: [Seed invariants](../platform/seed-invariants.md). The seed refreshes the views once at the end of a run ([Seed data](../platform/seed-data.md)).

## When to evolve

- A full refresh every 10 minutes suits a city network. When the duration histogram shows it is too slow, move to an incremental refresh or partitioning.
- Old buckets of the rollup are never deleted. Add retention (or roll them into the views' grain) when the table grows noticeably.
- Real-time returns and waste: now only the views hold them.
- If retention of the rollup is added, the dashboard reader must switch dates older than the retention to `mv_daily_location_sales`; today it reads the rollup for the whole period.
- Allocating order-level discounts to variants is not done: `line_total` stays before them.

## Journal

Problems and their solutions: [journal.md](journal.md).
