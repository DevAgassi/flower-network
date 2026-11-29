CREATE TYPE "public"."write_off_reason" AS ENUM('wilted', 'damaged', 'supplier_defect', 'lost', 'internal_use', 'other');--> statement-breakpoint
CREATE TYPE "public"."write_off_status" AS ENUM('draft', 'posted', 'cancelled');--> statement-breakpoint
CREATE TABLE "write_off_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"write_off_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"variant_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"reason" "write_off_reason" NOT NULL,
	"batch_id" uuid,
	"movement_id" uuid,
	"cost" bigint,
	CONSTRAINT "write_off_items_qty" CHECK ("write_off_items"."qty" > 0),
	CONSTRAINT "write_off_items_cost" CHECK ("write_off_items"."cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "write_offs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "write_offs_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"status" "write_off_status" DEFAULT 'draft' NOT NULL,
	"location_id" uuid NOT NULL,
	"note" text,
	"total_cost" bigint,
	"created_by" uuid NOT NULL,
	"posted_by" uuid,
	"posted_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "write_offs_total_cost" CHECK ("write_offs"."total_cost" >= 0),
	CONSTRAINT "write_offs_posted_fields" CHECK (("write_offs"."status" = 'posted') = ("write_offs"."total_cost" is not null) and ("write_offs"."status" = 'posted') = ("write_offs"."posted_at" is not null) and ("write_offs"."posted_at" is null) = ("write_offs"."posted_by" is null)),
	CONSTRAINT "write_offs_cancelled_at" CHECK (("write_offs"."status" = 'cancelled') = ("write_offs"."cancelled_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "write_off_items" ADD CONSTRAINT "write_off_items_write_off_id_write_offs_id_fk" FOREIGN KEY ("write_off_id") REFERENCES "public"."write_offs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "write_off_items" ADD CONSTRAINT "write_off_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "write_off_items" ADD CONSTRAINT "write_off_items_batch_id_stock_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."stock_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "write_off_items" ADD CONSTRAINT "write_off_items_movement_id_stock_movements_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."stock_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "write_offs" ADD CONSTRAINT "write_offs_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "write_offs" ADD CONSTRAINT "write_offs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "write_offs" ADD CONSTRAINT "write_offs_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "write_off_items_write_off_id_idx" ON "write_off_items" USING btree ("write_off_id","position");--> statement-breakpoint
CREATE INDEX "write_off_items_variant_id_idx" ON "write_off_items" USING btree ("variant_id");--> statement-breakpoint
CREATE INDEX "write_off_items_batch_id_idx" ON "write_off_items" USING btree ("batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "write_off_items_movement_id_unique" ON "write_off_items" USING btree ("movement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "write_offs_number_unique" ON "write_offs" USING btree ("number");--> statement-breakpoint
CREATE INDEX "write_offs_location_id_idx" ON "write_offs" USING btree ("location_id","id");--> statement-breakpoint
CREATE INDEX "write_offs_status_id_idx" ON "write_offs" USING btree ("status","id");