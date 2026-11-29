CREATE TYPE "public"."goods_receipt_status" AS ENUM('draft', 'posted', 'cancelled');--> statement-breakpoint
CREATE TABLE "goods_receipt_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"receipt_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"variant_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"unit_cost" bigint NOT NULL,
	"movement_id" uuid,
	CONSTRAINT "goods_receipt_items_qty" CHECK ("goods_receipt_items"."qty" > 0),
	CONSTRAINT "goods_receipt_items_unit_cost" CHECK ("goods_receipt_items"."unit_cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "goods_receipts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "goods_receipts_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"status" "goods_receipt_status" DEFAULT 'draft' NOT NULL,
	"location_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"supplier_document" varchar(100),
	"received_at" timestamp with time zone,
	"note" text,
	"total_cost" bigint DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"posted_by" uuid,
	"posted_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goods_receipts_total_cost" CHECK ("goods_receipts"."total_cost" >= 0),
	CONSTRAINT "goods_receipts_posted_fields" CHECK (("goods_receipts"."status" = 'posted') = ("goods_receipts"."posted_at" is not null) and ("goods_receipts"."posted_at" is null) = ("goods_receipts"."posted_by" is null)),
	CONSTRAINT "goods_receipts_cancelled_at" CHECK (("goods_receipts"."status" = 'cancelled') = ("goods_receipts"."cancelled_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_receipt_id_goods_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."goods_receipts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_movement_id_stock_movements_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."stock_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "goods_receipt_items_receipt_variant_unique" ON "goods_receipt_items" USING btree ("receipt_id","variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "goods_receipt_items_movement_id_unique" ON "goods_receipt_items" USING btree ("movement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "goods_receipts_number_unique" ON "goods_receipts" USING btree ("number");--> statement-breakpoint
CREATE INDEX "goods_receipts_location_id_idx" ON "goods_receipts" USING btree ("location_id","id");--> statement-breakpoint
CREATE INDEX "goods_receipts_supplier_id_idx" ON "goods_receipts" USING btree ("supplier_id","id");--> statement-breakpoint
CREATE INDEX "goods_receipts_status_id_idx" ON "goods_receipts" USING btree ("status","id");