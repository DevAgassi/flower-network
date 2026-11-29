CREATE TABLE "product_media" (
	"id" uuid PRIMARY KEY NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"storage_key" varchar(300) NOT NULL,
	"content_type" varchar(100) NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"byte_size" integer NOT NULL,
	"alt" varchar(300),
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_media_key_format" CHECK ("product_media"."storage_key" ~ '^media/'),
	CONSTRAINT "product_media_size_positive" CHECK ("product_media"."width" > 0 and "product_media"."height" > 0 and "product_media"."byte_size" > 0),
	CONSTRAINT "product_media_position_range" CHECK ("product_media"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "product_media" ADD CONSTRAINT "product_media_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "product_variants_id_product_id_unique" ON "product_variants" USING btree ("id","product_id");--> statement-breakpoint
ALTER TABLE "product_media" ADD CONSTRAINT "product_media_variant_of_product_fk" FOREIGN KEY ("variant_id","product_id") REFERENCES "public"."product_variants"("id","product_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "product_media_storage_key_unique" ON "product_media" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "product_media_product_id_position_idx" ON "product_media" USING btree ("product_id","position");--> statement-breakpoint
CREATE INDEX "product_media_variant_id_idx" ON "product_media" USING btree ("variant_id");