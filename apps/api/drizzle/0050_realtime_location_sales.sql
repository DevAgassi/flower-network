CREATE TABLE "realtime_location_sales" (
	"id" uuid PRIMARY KEY NOT NULL,
	"bucket_start" timestamp with time zone NOT NULL,
	"location_id" uuid NOT NULL,
	"channel" "order_channel" NOT NULL,
	"orders_count" integer NOT NULL,
	"items_qty" bigint NOT NULL,
	"goods_revenue" bigint NOT NULL,
	"shipping_revenue" bigint NOT NULL,
	"cost" bigint NOT NULL,
	CONSTRAINT "realtime_location_sales_orders_count" CHECK ("realtime_location_sales"."orders_count" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "realtime_location_sales_bucket_unique" ON "realtime_location_sales" USING btree ("bucket_start","location_id","channel");