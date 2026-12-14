-- ANL-01: materialized views of the analytics module
-- (docs/modules/analytics/README.md). The one exception to module isolation:
-- these views read other modules' tables, read-only. Created WITH DATA, so
-- they are readable at once (REFRESH ... CONCURRENTLY also needs a populated
-- view); AnalyticsRefresher keeps them current. The business day is the
-- local date in the network time zone of `settings`, read at refresh time.
-- Every view has a unique index on its key, required by CONCURRENTLY.

-- Sales per business day, location and channel. A sale counts on the day it
-- is posted: the first sale movement of the order (pickup `complete`,
-- courier `dispatch`, a counter sale at once), when its FIFO cost is known.
CREATE MATERIALIZED VIEW "mv_daily_location_sales" AS
WITH "tz" AS (
  SELECT "time_zone" FROM "settings" WHERE "singleton"
),
"posted" AS (
  SELECT m."source_id" AS "order_id", min(m."created_at") AS "posted_at"
  FROM "stock_movements" m
  WHERE m."type" IN ('sale_online', 'sale_pos') AND m."source_type" = 'order'
  GROUP BY m."source_id"
),
"lines" AS (
  SELECT i."order_id", sum(i."qty") AS "qty", sum(i."cost") AS "cost"
  FROM "order_items" i
  GROUP BY i."order_id"
)
SELECT
  (p."posted_at" AT TIME ZONE tz."time_zone")::date AS "business_date",
  o."location_id",
  o."channel",
  count(*)::integer AS "orders_count",
  coalesce(sum(l."qty"), 0)::bigint AS "items_qty",
  sum(o."item_total" + o."adjustment_total")::bigint AS "goods_revenue",
  sum(o."shipment_total")::bigint AS "shipping_revenue",
  coalesce(sum(l."cost"), 0)::bigint AS "cost"
FROM "posted" p
JOIN "orders" o ON o."id" = p."order_id"
LEFT JOIN "lines" l ON l."order_id" = o."id"
CROSS JOIN "tz"
GROUP BY 1, 2, 3
WITH DATA;
--> statement-breakpoint
CREATE UNIQUE INDEX "mv_daily_location_sales_key" ON "mv_daily_location_sales" ("business_date", "location_id", "channel");
--> statement-breakpoint

-- Sold lines per business day, location and variant: the popularity of
-- products. `line_total` is the line after its own discounts, before
-- order-level ones. Custom bouquets (no variant) are one row with a null
-- `variant_id` per day and location.
CREATE MATERIALIZED VIEW "mv_daily_variant_sales" AS
WITH "tz" AS (
  SELECT "time_zone" FROM "settings" WHERE "singleton"
),
"posted" AS (
  SELECT m."source_id" AS "order_id", min(m."created_at") AS "posted_at"
  FROM "stock_movements" m
  WHERE m."type" IN ('sale_online', 'sale_pos') AND m."source_type" = 'order'
  GROUP BY m."source_id"
)
SELECT
  (p."posted_at" AT TIME ZONE tz."time_zone")::date AS "business_date",
  o."location_id",
  i."variant_id",
  count(DISTINCT o."id")::integer AS "orders_count",
  sum(i."qty")::bigint AS "qty",
  sum(i."total")::bigint AS "line_total",
  coalesce(sum(i."cost"), 0)::bigint AS "cost"
FROM "posted" p
JOIN "orders" o ON o."id" = p."order_id"
JOIN "order_items" i ON i."order_id" = o."id"
CROSS JOIN "tz"
GROUP BY 1, 2, 3
WITH DATA;
--> statement-breakpoint
CREATE UNIQUE INDEX "mv_daily_variant_sales_key" ON "mv_daily_variant_sales" ("business_date", "location_id", "variant_id") NULLS NOT DISTINCT;
--> statement-breakpoint

-- Received returns per business day of receipt, location and reason.
-- `returned_value` is what the customer paid for the goods that came back
-- (refund_value); `returned_cost` is their cost (restock and write_off
-- items), taken back out of the cost of sales.
CREATE MATERIALIZED VIEW "mv_daily_location_returns" AS
WITH "tz" AS (
  SELECT "time_zone" FROM "settings" WHERE "singleton"
)
SELECT
  (r."received_at" AT TIME ZONE tz."time_zone")::date AS "business_date",
  r."location_id",
  r."reason",
  count(*)::integer AS "returns_count",
  sum(r."refund_value")::bigint AS "returned_value",
  sum(r."total_cost")::bigint AS "returned_cost"
FROM "return_authorizations" r
CROSS JOIN "tz"
WHERE r."state" = 'received'
GROUP BY 1, 2, 3
WITH DATA;
--> statement-breakpoint
CREATE UNIQUE INDEX "mv_daily_location_returns_key" ON "mv_daily_location_returns" ("business_date", "location_id", "reason");
--> statement-breakpoint

-- Waste per business day, location, variant and reason: every piece that
-- left stock without a sale. `reason` is the write-off reason, or
-- `returned` (a returned piece written off), `transfer_loss`,
-- `count_shortage`. Cost and age come from the consumed batch shares;
-- `qty_age_hours` is Σ pieces × whole hours since the batch was received,
-- so the average age is `qty_age_hours / qty`.
CREATE MATERIALIZED VIEW "mv_daily_location_waste" AS
WITH "tz" AS (
  SELECT "time_zone" FROM "settings" WHERE "singleton"
),
"lost" AS (
  SELECT
    m."id",
    m."location_id",
    m."variant_id",
    m."created_at",
    CASE
      WHEN m."type" = 'write_off' AND m."source_type" = 'write_off' THEN w."reason"::text
      WHEN m."type" = 'write_off' THEN 'returned'
      WHEN m."type" = 'transfer_loss' THEN 'transfer_loss'
      ELSE 'count_shortage'
    END AS "reason"
  FROM "stock_movements" m
  LEFT JOIN "write_off_items" w ON w."movement_id" = m."id"
  WHERE m."type" IN ('write_off', 'transfer_loss')
    OR (m."type" = 'count_adjustment' AND m."qty" < 0)
)
SELECT
  (l."created_at" AT TIME ZONE tz."time_zone")::date AS "business_date",
  l."location_id",
  l."variant_id",
  l."reason",
  sum(c."qty")::bigint AS "qty",
  sum(c."qty" * b."unit_cost")::bigint AS "cost",
  sum(c."qty" * floor(extract(epoch FROM l."created_at" - b."received_at") / 3600))::bigint AS "qty_age_hours"
FROM "lost" l
JOIN "stock_batch_consumptions" c ON c."movement_id" = l."id"
JOIN "stock_batches" b ON b."id" = c."batch_id"
CROSS JOIN "tz"
GROUP BY 1, 2, 3, 4
WITH DATA;
--> statement-breakpoint
CREATE UNIQUE INDEX "mv_daily_location_waste_key" ON "mv_daily_location_waste" ("business_date", "location_id", "variant_id", "reason");
