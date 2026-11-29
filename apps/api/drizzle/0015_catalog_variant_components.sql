CREATE TYPE "public"."kit_type" AS ENUM('none', 'stocked', 'made_to_order');--> statement-breakpoint
CREATE TABLE "variant_components" (
	"kit_variant_id" uuid NOT NULL,
	"component_variant_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "variant_components_kit_variant_id_component_variant_id_pk" PRIMARY KEY("kit_variant_id","component_variant_id"),
	CONSTRAINT "variant_components_qty_range" CHECK ("variant_components"."qty" between 1 and 1000),
	CONSTRAINT "variant_components_not_self" CHECK ("variant_components"."kit_variant_id" <> "variant_components"."component_variant_id")
);
--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "kit_type" "kit_type" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "variant_components" ADD CONSTRAINT "variant_components_kit_variant_id_product_variants_id_fk" FOREIGN KEY ("kit_variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variant_components" ADD CONSTRAINT "variant_components_component_variant_id_product_variants_id_fk" FOREIGN KEY ("component_variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "variant_components_component_idx" ON "variant_components" USING btree ("component_variant_id");