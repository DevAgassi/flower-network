CREATE TYPE "public"."adjustment_source" AS ENUM('promotion', 'shipping', 'manual');--> statement-breakpoint
CREATE TYPE "public"."order_channel" AS ENUM('online', 'pos');--> statement-breakpoint
CREATE TYPE "public"."order_payment_state" AS ENUM('pending', 'paid', 'failed', 'refunded', 'partially_refunded');--> statement-breakpoint
CREATE TYPE "public"."order_state" AS ENUM('placed', 'confirmed', 'assembling', 'ready_for_pickup', 'in_delivery', 'completed', 'cancelled', 'pickup_expired');--> statement-breakpoint
CREATE TABLE "order_adjustments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"order_item_id" uuid,
	"source_type" "adjustment_source" NOT NULL,
	"source_id" uuid,
	"label" varchar(200) NOT NULL,
	"amount" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_adjustments_no_shipping_yet" CHECK ("order_adjustments"."source_type" <> 'shipping'),
	CONSTRAINT "order_adjustments_promotion_discount" CHECK ("order_adjustments"."source_type" <> 'promotion' or "order_adjustments"."amount" <= 0)
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"product_name" varchar(200) NOT NULL,
	"sku" varchar(64) NOT NULL,
	"qty" integer NOT NULL,
	"unit_price" bigint NOT NULL,
	"amount" bigint NOT NULL,
	"adjustment_total" bigint NOT NULL,
	"total" bigint NOT NULL,
	"unit_cost" bigint,
	"cost" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_items_qty" CHECK ("order_items"."qty" > 0),
	CONSTRAINT "order_items_unit_price" CHECK ("order_items"."unit_price" > 0),
	CONSTRAINT "order_items_amount" CHECK ("order_items"."amount" = "order_items"."unit_price" * "order_items"."qty"),
	CONSTRAINT "order_items_total" CHECK ("order_items"."total" >= 0 and "order_items"."total" = "order_items"."amount" + "order_items"."adjustment_total"),
	CONSTRAINT "order_items_cost" CHECK (("order_items"."unit_cost" is null) = ("order_items"."cost" is null) and coalesce("order_items"."cost", 0) >= 0 and coalesce("order_items"."unit_cost", 0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" varchar(10) NOT NULL,
	"token" varchar(43) NOT NULL,
	"channel" "order_channel" NOT NULL,
	"location_id" uuid NOT NULL,
	"state" "order_state" DEFAULT 'placed' NOT NULL,
	"payment_state" "order_payment_state" DEFAULT 'pending' NOT NULL,
	"contact_name" varchar(200) NOT NULL,
	"contact_phone" varchar(32) NOT NULL,
	"contact_email" varchar(254),
	"item_total" bigint NOT NULL,
	"adjustment_total" bigint NOT NULL,
	"promo_total" bigint NOT NULL,
	"shipment_total" bigint NOT NULL,
	"total" bigint NOT NULL,
	"payment_total" bigint DEFAULT 0 NOT NULL,
	"cart_token_hash" varchar(64),
	"public_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"private_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"placed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_number_format" CHECK ("orders"."number" ~ '^R[0-9]{9}$'),
	CONSTRAINT "orders_item_total" CHECK ("orders"."item_total" >= 0),
	CONSTRAINT "orders_promo_total" CHECK ("orders"."promo_total" <= 0),
	CONSTRAINT "orders_shipment_total" CHECK ("orders"."shipment_total" >= 0),
	CONSTRAINT "orders_payment_total" CHECK ("orders"."payment_total" >= 0),
	CONSTRAINT "orders_total" CHECK ("orders"."total" >= 0 and "orders"."total" = "orders"."item_total" + "orders"."shipment_total" + "orders"."adjustment_total")
);
--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD CONSTRAINT "order_adjustments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD CONSTRAINT "order_adjustments_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_adjustments_order_id_idx" ON "order_adjustments" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_items_order_id_idx" ON "order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_items_variant_id_idx" ON "order_items" USING btree ("variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_number_unique" ON "orders" USING btree ("number");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_token_unique" ON "orders" USING btree ("token");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_cart_token_hash_unique" ON "orders" USING btree ("cart_token_hash") WHERE "orders"."cart_token_hash" is not null;--> statement-breakpoint
CREATE INDEX "orders_location_id_idx" ON "orders" USING btree ("location_id","id");