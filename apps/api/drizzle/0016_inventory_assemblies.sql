CREATE TYPE "public"."assembly_status" AS ENUM('draft', 'posted', 'cancelled');--> statement-breakpoint
CREATE TABLE "assemblies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "assemblies_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"status" "assembly_status" DEFAULT 'draft' NOT NULL,
	"location_id" uuid NOT NULL,
	"note" text,
	"total_cost" bigint,
	"created_by" uuid NOT NULL,
	"posted_by" uuid,
	"posted_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assemblies_total_cost" CHECK ("assemblies"."total_cost" >= 0),
	CONSTRAINT "assemblies_posted_fields" CHECK (("assemblies"."status" = 'posted') = ("assemblies"."total_cost" is not null) and ("assemblies"."status" = 'posted') = ("assemblies"."posted_at" is not null) and ("assemblies"."posted_at" is null) = ("assemblies"."posted_by" is null)),
	CONSTRAINT "assemblies_cancelled_at" CHECK (("assemblies"."status" = 'cancelled') = ("assemblies"."cancelled_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "assembly_components" (
	"id" uuid PRIMARY KEY NOT NULL,
	"assembly_item_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"variant_id" uuid NOT NULL,
	"qty_per_kit" integer NOT NULL,
	"qty" integer NOT NULL,
	"movement_id" uuid NOT NULL,
	"cost" bigint NOT NULL,
	CONSTRAINT "assembly_components_qty_per_kit" CHECK ("assembly_components"."qty_per_kit" > 0),
	CONSTRAINT "assembly_components_qty" CHECK ("assembly_components"."qty" > 0),
	CONSTRAINT "assembly_components_cost" CHECK ("assembly_components"."cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "assembly_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"assembly_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"variant_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"movement_id" uuid,
	"unit_cost" bigint,
	"cost" bigint,
	CONSTRAINT "assembly_items_qty" CHECK ("assembly_items"."qty" > 0),
	CONSTRAINT "assembly_items_unit_cost" CHECK ("assembly_items"."unit_cost" >= 0),
	CONSTRAINT "assembly_items_cost" CHECK ("assembly_items"."cost" >= 0)
);
--> statement-breakpoint
ALTER TABLE "assemblies" ADD CONSTRAINT "assemblies_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assemblies" ADD CONSTRAINT "assemblies_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assemblies" ADD CONSTRAINT "assemblies_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assembly_components" ADD CONSTRAINT "assembly_components_assembly_item_id_assembly_items_id_fk" FOREIGN KEY ("assembly_item_id") REFERENCES "public"."assembly_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assembly_components" ADD CONSTRAINT "assembly_components_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assembly_components" ADD CONSTRAINT "assembly_components_movement_id_stock_movements_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."stock_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assembly_items" ADD CONSTRAINT "assembly_items_assembly_id_assemblies_id_fk" FOREIGN KEY ("assembly_id") REFERENCES "public"."assemblies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assembly_items" ADD CONSTRAINT "assembly_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assembly_items" ADD CONSTRAINT "assembly_items_movement_id_stock_movements_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."stock_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assemblies_number_unique" ON "assemblies" USING btree ("number");--> statement-breakpoint
CREATE INDEX "assemblies_location_id_idx" ON "assemblies" USING btree ("location_id","id");--> statement-breakpoint
CREATE INDEX "assemblies_status_id_idx" ON "assemblies" USING btree ("status","id");--> statement-breakpoint
CREATE INDEX "assembly_components_item_id_idx" ON "assembly_components" USING btree ("assembly_item_id","position");--> statement-breakpoint
CREATE INDEX "assembly_components_variant_id_idx" ON "assembly_components" USING btree ("variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assembly_components_movement_id_unique" ON "assembly_components" USING btree ("movement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assembly_items_assembly_variant_unique" ON "assembly_items" USING btree ("assembly_id","variant_id");--> statement-breakpoint
CREATE INDEX "assembly_items_variant_id_idx" ON "assembly_items" USING btree ("variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assembly_items_movement_id_unique" ON "assembly_items" USING btree ("movement_id");