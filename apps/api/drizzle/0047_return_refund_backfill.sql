-- Custom SQL migration file, put your code below! --
-- PAY-06: fills return_authorizations.refund_value and .refunded for the
-- returns received before the columns existed.
--
-- pg_temp.pay06_returned_value mirrors returnedValue
-- (apps/api/src/orders/returned-value.ts) over the given returns of one order:
-- Σ total_i × q_i / qty_i as one exact fraction num / den (numeric integers
-- are exact), × goods total / lines total, rounded down once.
CREATE FUNCTION pg_temp.pay06_returned_value(p_order uuid, p_returns uuid[]) RETURNS bigint AS $$
DECLARE
  lines_total numeric;
  goods_total numeric;
  num numeric := 0;
  den numeric := 1;
  r record;
BEGIN
  SELECT coalesce(sum(oi."total"), 0) INTO lines_total
    FROM "order_items" oi WHERE oi."order_id" = p_order;
  IF lines_total <= 0 THEN RETURN 0; END IF;
  SELECT lines_total + coalesce(sum(a."amount"), 0) INTO goods_total
    FROM "order_adjustments" a
    WHERE a."order_id" = p_order AND a."order_item_id" IS NULL AND a."shipment_id" IS NULL;
  IF goods_total <= 0 THEN RETURN 0; END IF;
  FOR r IN
    SELECT oi."qty" AS line_qty, oi."total" AS line_total, sum(ri."qty") AS back
      FROM "return_items" ri
      JOIN "order_items" oi ON oi."id" = ri."order_item_id"
      WHERE ri."return_authorization_id" = ANY (p_returns)
      GROUP BY oi."id", oi."qty", oi."total"
      ORDER BY oi."id"
  LOOP
    num := num * r.line_qty + r.line_total * r.back * den;
    den := den * r.line_qty;
  END LOOP;
  RETURN div(num * goods_total, den * lines_total)::bigint;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Each received return gets the growth of its order's returned value, in the
-- order the returns were received: the values of an order add up exactly.
WITH "seq" AS (
  SELECT
    ra."id",
    ra."order_id",
    array_agg(ra."id") OVER w_upto AS "upto",
    coalesce(array_agg(ra."id") OVER w_before, '{}'::uuid[]) AS "before"
  FROM "return_authorizations" ra
  WHERE ra."state" = 'received'
  WINDOW
    w_upto AS (PARTITION BY ra."order_id" ORDER BY ra."received_at", ra."number" ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW),
    w_before AS (PARTITION BY ra."order_id" ORDER BY ra."received_at", ra."number" ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
)
UPDATE "return_authorizations" ra
SET "refund_value" = pg_temp.pay06_returned_value(s."order_id", s."upto")
                   - pg_temp.pay06_returned_value(s."order_id", s."before")
FROM "seq" s
WHERE ra."id" = s."id";
--> statement-breakpoint
-- Before PAY-06 the `return` limit was per order, so a refund linked to RA-1
-- could cover the value of RA-2. The order's pending and completed return
-- refunds are therefore spread over its received returns in the order they
-- were received, each up to its value; any excess stays on the last one.
WITH "paid_back" AS (
  SELECT r."order_id", sum(r."amount") AS "total"
  FROM "refunds" r
  WHERE r."reason" = 'return' AND r."state" <> 'failed'
  GROUP BY r."order_id"
), "seq" AS (
  SELECT
    ra."id",
    ra."refund_value",
    coalesce(sum(ra."refund_value") OVER w_before, 0) AS "before",
    row_number() OVER w_desc = 1 AS "last",
    sum(ra."refund_value") OVER (PARTITION BY ra."order_id") AS "value_total",
    p."total"
  FROM "return_authorizations" ra
  JOIN "paid_back" p ON p."order_id" = ra."order_id"
  WHERE ra."state" = 'received'
  WINDOW
    w_before AS (PARTITION BY ra."order_id" ORDER BY ra."received_at", ra."number" ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),
    w_desc AS (PARTITION BY ra."order_id" ORDER BY ra."received_at" DESC, ra."number" DESC)
)
UPDATE "return_authorizations" ra
SET "refunded" = least(s."refund_value", greatest(s."total" - s."before", 0))
               + CASE WHEN s."last" THEN greatest(s."total" - s."value_total", 0) ELSE 0 END
FROM "seq" s
WHERE ra."id" = s."id";
