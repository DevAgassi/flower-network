CREATE TABLE "stock_batch_consumptions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"movement_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_batch_consumptions_qty" CHECK ("stock_batch_consumptions"."qty" > 0)
);
--> statement-breakpoint
CREATE TABLE "stock_batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"location_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"movement_id" uuid NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"qty_received" integer NOT NULL,
	"qty_remaining" integer NOT NULL,
	"unit_cost" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_batches_qty_received" CHECK ("stock_batches"."qty_received" > 0),
	CONSTRAINT "stock_batches_qty_remaining" CHECK ("stock_batches"."qty_remaining" >= 0 and "stock_batches"."qty_remaining" <= "stock_batches"."qty_received"),
	CONSTRAINT "stock_batches_unit_cost" CHECK ("stock_batches"."unit_cost" >= 0)
);
--> statement-breakpoint
ALTER TABLE "stock_batch_consumptions" ADD CONSTRAINT "stock_batch_consumptions_movement_id_stock_movements_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."stock_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batch_consumptions" ADD CONSTRAINT "stock_batch_consumptions_batch_id_stock_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."stock_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_movement_id_stock_movements_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."stock_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_batch_consumptions_movement_batch_unique" ON "stock_batch_consumptions" USING btree ("movement_id","batch_id");--> statement-breakpoint
CREATE INDEX "stock_batch_consumptions_batch_id_idx" ON "stock_batch_consumptions" USING btree ("batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_batches_movement_id_unique" ON "stock_batches" USING btree ("movement_id");--> statement-breakpoint
CREATE INDEX "stock_batches_fifo_idx" ON "stock_batches" USING btree ("location_id","variant_id","received_at","id") WHERE "stock_batches"."qty_remaining" > 0;--> statement-breakpoint
CREATE INDEX "stock_batches_location_open_idx" ON "stock_batches" USING btree ("location_id","received_at","id") WHERE "stock_batches"."qty_remaining" > 0;--> statement-breakpoint
CREATE INDEX "stock_batches_variant_id_idx" ON "stock_batches" USING btree ("variant_id");