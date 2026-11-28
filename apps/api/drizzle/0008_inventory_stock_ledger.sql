CREATE TYPE "public"."stock_movement_type" AS ENUM('receipt', 'sale_online', 'sale_pos', 'return', 'write_off', 'transfer_out', 'transfer_in', 'transfer_loss', 'assembly_consume', 'assembly_produce', 'count_adjustment');--> statement-breakpoint
CREATE TYPE "public"."stock_source_type" AS ENUM('goods_receipt', 'order', 'stock_transfer', 'stock_count', 'return', 'write_off', 'assembly');--> statement-breakpoint
CREATE TABLE "location_stocks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"location_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"physical_qty" integer DEFAULT 0 NOT NULL,
	"reserved_qty" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "location_stocks_physical_qty" CHECK ("location_stocks"."physical_qty" >= 0),
	CONSTRAINT "location_stocks_reserved_qty" CHECK ("location_stocks"."reserved_qty" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"location_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"type" "stock_movement_type" NOT NULL,
	"qty" integer NOT NULL,
	"qty_after" integer NOT NULL,
	"source_type" "stock_source_type" NOT NULL,
	"source_id" uuid NOT NULL,
	"reason" varchar(500),
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movements_qty_after" CHECK ("stock_movements"."qty_after" >= 0),
	CONSTRAINT "stock_movements_qty_sign" CHECK (case
        when "stock_movements"."type" in ('receipt', 'return', 'transfer_in', 'assembly_produce') then "stock_movements"."qty" > 0
        when "stock_movements"."type" = 'count_adjustment' then "stock_movements"."qty" <> 0
        else "stock_movements"."qty" < 0
      end)
);
--> statement-breakpoint
ALTER TABLE "location_stocks" ADD CONSTRAINT "location_stocks_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_stocks" ADD CONSTRAINT "location_stocks_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "location_stocks_location_variant_unique" ON "location_stocks" USING btree ("location_id","variant_id");--> statement-breakpoint
CREATE INDEX "location_stocks_variant_id_idx" ON "location_stocks" USING btree ("variant_id");--> statement-breakpoint
CREATE INDEX "stock_movements_location_variant_idx" ON "stock_movements" USING btree ("location_id","variant_id","id");--> statement-breakpoint
CREATE INDEX "stock_movements_location_id_idx" ON "stock_movements" USING btree ("location_id","id");--> statement-breakpoint
CREATE INDEX "stock_movements_source_idx" ON "stock_movements" USING btree ("source_type","source_id");