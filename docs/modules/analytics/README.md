---
title: Analytics
module: analytics
kind: overview
audience: [developer]
---

# Analytics

Sales, returns and waste per store and per day, read from materialized views instead of the live tables. The owner dashboard (ANL-03) reads them; ANL-01 builds the views and keeps them current.

Roadmap: ANL-01 ([#76](https://github.com/DevAgassi/flower-network/issues/76)), ANL-02 ([#77](https://github.com/DevAgassi/flower-network/issues/77)), ANL-03 ([#78](https://github.com/DevAgassi/flower-network/issues/78)) in [ROADMAP.md](../../../ROADMAP.md) · Design: [Analytics](../../architecture.md#analytics)

## Pieces

| Piece                                      | Code                                                                                                                                                                             |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Four views, `analytics_view_refreshes`     | [`analytics.schema.ts`](../../../apps/api/src/analytics/analytics.schema.ts), migration `0049_analytics_views.sql`                                                               |
| `AnalyticsRefresher` (cron, lock, metrics) | [`analytics-refresher.service.ts`](../../../apps/api/src/analytics/analytics-refresher.service.ts), [`analytics.module.ts`](../../../apps/api/src/analytics/analytics.module.ts) |
| `db:verify` checks                         | [`analytics-checks.ts`](../../../apps/api/src/analytics/analytics-checks.ts)                                                                                                     |
| Prometheus alerts                          | [`analytics.yml`](../../../infra/prometheus/rules/analytics.yml)                                                                                                                 |

There is no API yet: the read endpoints and their permission come with the dashboard (ANL-03).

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

## Data checks

`pnpm db:verify` runs four `analytics_*` checks ([`analytics-checks.ts`](../../../apps/api/src/analytics/analytics-checks.ts)) that compare the views with the documents: `analytics_sales_match_orders`, `analytics_variant_sales_match_location_sales`, `analytics_returns_match_documents`, `analytics_waste_matches_documents`. Refreshing writes, but `db:verify` is read-only: it refreshes the views (a plain `REFRESH`) inside a transaction that it rolls back, and runs the checks in it. Given a `Transaction`, the same is a savepoint. A plain `REFRESH` holds an exclusive lock on each view until the rollback, so on a live database readers and the scheduled refresh wait for `db:verify` to finish (seconds on the demo data). The list: [Seed invariants](../platform/seed-invariants.md). The seed refreshes the views once at the end of a run ([Seed data](../platform/seed-data.md)).

## When to evolve

- A full refresh every 10 minutes suits a city network. When the duration histogram shows it is too slow, move to an incremental refresh or partitioning.
- Real time for "today": ANL-02 ([#77](https://github.com/DevAgassi/flower-network/issues/77)), a rollup updated from the outbox.
- The read API, permission and dashboard: ANL-03 ([#78](https://github.com/DevAgassi/flower-network/issues/78)).
- Allocating order-level discounts to variants is not done: `line_total` stays before them.

## Journal

Problems and their solutions: [journal.md](journal.md).
