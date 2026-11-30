CREATE TABLE "delivery_zones" (
	"id" uuid PRIMARY KEY NOT NULL,
	"location_id" uuid NOT NULL,
	"radius_m" integer NOT NULL,
	"cost" bigint NOT NULL,
	"min_order_total" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_zones_radius" CHECK ("delivery_zones"."radius_m" between 1 and 100000),
	CONSTRAINT "delivery_zones_cost" CHECK ("delivery_zones"."cost" >= 0),
	CONSTRAINT "delivery_zones_min_order_total" CHECK ("delivery_zones"."min_order_total" >= 0)
);
--> statement-breakpoint
CREATE TABLE "shipping_rates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"shipment_id" uuid NOT NULL,
	"method" "shipment_method" NOT NULL,
	"cost" bigint NOT NULL,
	"is_selected" boolean DEFAULT false NOT NULL,
	"zone_radius_m" integer,
	"distance_m" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipping_rates_cost" CHECK ("shipping_rates"."cost" >= 0),
	CONSTRAINT "shipping_rates_zone" CHECK (("shipping_rates"."zone_radius_m" is null) = ("shipping_rates"."distance_m" is null) and ("shipping_rates"."method" = 'courier' or "shipping_rates"."zone_radius_m" is null) and coalesce("shipping_rates"."distance_m", 0) <= coalesce("shipping_rates"."zone_radius_m", 0))
);
--> statement-breakpoint
ALTER TABLE "order_adjustments" DROP CONSTRAINT "order_adjustments_no_shipping_yet";--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "delivery_latitude" double precision;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "delivery_longitude" double precision;--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD COLUMN "shipment_id" uuid;--> statement-breakpoint
ALTER TABLE "delivery_zones" ADD CONSTRAINT "delivery_zones_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipping_rates" ADD CONSTRAINT "shipping_rates_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_zones_location_radius_unique" ON "delivery_zones" USING btree ("location_id","radius_m");--> statement-breakpoint
CREATE UNIQUE INDEX "shipping_rates_shipment_method_unique" ON "shipping_rates" USING btree ("shipment_id","method");--> statement-breakpoint
CREATE UNIQUE INDEX "shipping_rates_one_selected" ON "shipping_rates" USING btree ("shipment_id") WHERE "shipping_rates"."is_selected";--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD CONSTRAINT "order_adjustments_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_delivery_point" CHECK (("shipments"."delivery_latitude" is null) = ("shipments"."delivery_longitude" is null) and ("shipments"."method" = 'courier' or "shipments"."delivery_latitude" is null) and coalesce("shipments"."delivery_latitude", 0) between -90 and 90 and coalesce("shipments"."delivery_longitude", 0) between -180 and 180);--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD CONSTRAINT "order_adjustments_target" CHECK (("order_adjustments"."source_type" <> 'shipping' or "order_adjustments"."shipment_id" is not null) and ("order_adjustments"."shipment_id" is null or "order_adjustments"."order_item_id" is null));--> statement-breakpoint
-- Backfill (FUL-02): every existing shipment gets its selected rate. No order
-- had a delivery cost before, so the cost is 0; the rate reuses the
-- shipment's UUIDv7 as its id (PostgreSQL 17 has no uuidv7()).
INSERT INTO "shipping_rates" ("id", "shipment_id", "method", "cost", "is_selected", "created_at")
SELECT "id", "id", "method", 0, true, "created_at" FROM "shipments";
