CREATE TYPE "public"."shipment_method" AS ENUM('pickup', 'courier');--> statement-breakpoint
CREATE TYPE "public"."shipment_state" AS ENUM('pending', 'ready', 'shipped', 'delivered', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."order_shipment_state" AS ENUM('pending', 'ready', 'shipped', 'delivered', 'cancelled');--> statement-breakpoint
CREATE TABLE "shipments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"method" "shipment_method" NOT NULL,
	"state" "shipment_state" DEFAULT 'pending' NOT NULL,
	"delivery_address" varchar(500),
	"public_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"private_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipments_delivery_address" CHECK (("shipments"."method" = 'courier') = ("shipments"."delivery_address" is not null) and coalesce(length(trim("shipments"."delivery_address")), 1) > 0)
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "shipment_state" "order_shipment_state" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "shipments_order_id_unique" ON "shipments" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "shipments_location_id_idx" ON "shipments" USING btree ("location_id");--> statement-breakpoint
-- Backfill: orders placed before FUL-01 get their one shipment (ADR-2). Only
-- `in_delivery` implies a courier; its address was never asked for. The id
-- reuses the order's UUIDv7 (one shipment per order, its placement time).
INSERT INTO "shipments" ("id", "order_id", "location_id", "method", "state", "delivery_address", "created_at", "updated_at")
SELECT o."id", o."id", o."location_id",
	(CASE WHEN o."state" = 'in_delivery' THEN 'courier' ELSE 'pickup' END)::"shipment_method",
	(CASE o."state"
		WHEN 'ready_for_pickup' THEN 'ready'
		WHEN 'in_delivery' THEN 'shipped'
		WHEN 'completed' THEN 'delivered'
		WHEN 'cancelled' THEN 'cancelled'
		WHEN 'pickup_expired' THEN 'cancelled'
		ELSE 'pending'
	END)::"shipment_state",
	CASE WHEN o."state" = 'in_delivery' THEN 'unknown (placed before FUL-01)' END,
	o."created_at", o."updated_at"
FROM "orders" o;--> statement-breakpoint
UPDATE "orders" o SET "shipment_state" = s."state"::text::"order_shipment_state"
FROM "shipments" s WHERE s."order_id" = o."id";
