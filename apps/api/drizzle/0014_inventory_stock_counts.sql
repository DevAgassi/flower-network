CREATE TYPE "public"."stock_count_status" AS ENUM('draft', 'posted', 'cancelled');--> statement-breakpoint
CREATE TABLE "stock_count_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"count_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"variant_id" uuid NOT NULL,
	"expected_qty" integer NOT NULL,
	"counted_qty" integer NOT NULL,
	"reason" varchar(500),
	"movement_id" uuid,
	"cost" bigint,
	CONSTRAINT "stock_count_items_expected_qty" CHECK ("stock_count_items"."expected_qty" >= 0),
	CONSTRAINT "stock_count_items_counted_qty" CHECK ("stock_count_items"."counted_qty" >= 0),
	CONSTRAINT "stock_count_items_cost" CHECK ("stock_count_items"."cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_counts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "stock_counts_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"status" "stock_count_status" DEFAULT 'draft' NOT NULL,
	"location_id" uuid NOT NULL,
	"note" text,
	"counted_at" timestamp with time zone NOT NULL,
	"shortage_cost" bigint,
	"surplus_cost" bigint,
	"created_by" uuid NOT NULL,
	"posted_by" uuid,
	"posted_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_counts_shortage_cost" CHECK ("stock_counts"."shortage_cost" >= 0),
	CONSTRAINT "stock_counts_surplus_cost" CHECK ("stock_counts"."surplus_cost" >= 0),
	CONSTRAINT "stock_counts_posted_fields" CHECK (("stock_counts"."status" = 'posted') = ("stock_counts"."shortage_cost" is not null) and ("stock_counts"."status" = 'posted') = ("stock_counts"."surplus_cost" is not null) and ("stock_counts"."status" = 'posted') = ("stock_counts"."posted_at" is not null) and ("stock_counts"."posted_at" is null) = ("stock_counts"."posted_by" is null)),
	CONSTRAINT "stock_counts_cancelled_at" CHECK (("stock_counts"."status" = 'cancelled') = ("stock_counts"."cancelled_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "stock_count_items" ADD CONSTRAINT "stock_count_items_count_id_stock_counts_id_fk" FOREIGN KEY ("count_id") REFERENCES "public"."stock_counts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_items" ADD CONSTRAINT "stock_count_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_items" ADD CONSTRAINT "stock_count_items_movement_id_stock_movements_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."stock_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_count_items_count_variant_unique" ON "stock_count_items" USING btree ("count_id","variant_id");--> statement-breakpoint
CREATE INDEX "stock_count_items_count_id_idx" ON "stock_count_items" USING btree ("count_id","position");--> statement-breakpoint
CREATE INDEX "stock_count_items_variant_id_idx" ON "stock_count_items" USING btree ("variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_count_items_movement_id_unique" ON "stock_count_items" USING btree ("movement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_counts_number_unique" ON "stock_counts" USING btree ("number");--> statement-breakpoint
CREATE INDEX "stock_counts_location_id_idx" ON "stock_counts" USING btree ("location_id","id");--> statement-breakpoint
CREATE INDEX "stock_counts_status_id_idx" ON "stock_counts" USING btree ("status","id");--> statement-breakpoint
CREATE INDEX "stock_batches_location_variant_received_idx" ON "stock_batches" USING btree ("location_id","variant_id","received_at","id");