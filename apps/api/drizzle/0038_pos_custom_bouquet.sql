CREATE TYPE "public"."order_item_kind" AS ENUM('variant', 'custom_bouquet');--> statement-breakpoint
CREATE TABLE "order_item_components" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_item_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"product_name" varchar(200) NOT NULL,
	"sku" varchar(64) NOT NULL,
	"qty" integer NOT NULL,
	"unit_price" bigint NOT NULL,
	CONSTRAINT "order_item_components_qty" CHECK ("order_item_components"."qty" between 1 and 1000),
	CONSTRAINT "order_item_components_unit_price" CHECK ("order_item_components"."unit_price" > 0)
);
--> statement-breakpoint
ALTER TABLE "order_items" ALTER COLUMN "variant_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ALTER COLUMN "sku" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "kind" "order_item_kind" DEFAULT 'variant' NOT NULL;--> statement-breakpoint
ALTER TABLE "order_item_components" ADD CONSTRAINT "order_item_components_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_item_components" ADD CONSTRAINT "order_item_components_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_item_components_item_variant_unique" ON "order_item_components" USING btree ("order_item_id","variant_id");--> statement-breakpoint
CREATE INDEX "order_item_components_variant_id_idx" ON "order_item_components" USING btree ("variant_id");--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_kind_variant" CHECK (("order_items"."kind" = 'variant') = ("order_items"."variant_id" is not null));--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_kind_sku" CHECK (("order_items"."kind" = 'variant') = ("order_items"."sku" is not null));