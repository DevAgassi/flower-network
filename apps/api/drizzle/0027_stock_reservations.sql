CREATE TYPE "public"."stock_reservation_state" AS ENUM('active', 'released', 'consumed');--> statement-breakpoint
CREATE TABLE "stock_reservations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"location_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"source_type" "stock_source_type" NOT NULL,
	"source_id" uuid NOT NULL,
	"source_line_id" uuid NOT NULL,
	"state" "stock_reservation_state" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "stock_reservations_qty" CHECK ("stock_reservations"."qty" > 0),
	CONSTRAINT "stock_reservations_closed" CHECK (("stock_reservations"."state" = 'active') = ("stock_reservations"."closed_at" is null))
);
--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "pickup_hold_hours" smallint DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "pickup_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_reservations_source_idx" ON "stock_reservations" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE INDEX "stock_reservations_active_idx" ON "stock_reservations" USING btree ("location_id","variant_id") WHERE "stock_reservations"."state" = 'active';--> statement-breakpoint
CREATE INDEX "orders_pickup_expiry" ON "orders" USING btree ("pickup_expires_at") WHERE "orders"."state" = 'ready_for_pickup';--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_pickup_hold_hours" CHECK ("locations"."pickup_hold_hours" between 1 and 168);