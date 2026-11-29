CREATE TYPE "public"."stock_transfer_status" AS ENUM('draft', 'shipped', 'received', 'closed', 'cancelled');--> statement-breakpoint
CREATE TABLE "stock_transfer_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"transfer_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"variant_id" uuid NOT NULL,
	"qty_sent" integer NOT NULL,
	"qty_received" integer,
	"out_movement_id" uuid,
	"loss_cost" bigint,
	CONSTRAINT "stock_transfer_items_qty_sent" CHECK ("stock_transfer_items"."qty_sent" > 0),
	CONSTRAINT "stock_transfer_items_qty_received" CHECK ("stock_transfer_items"."qty_received" between 0 and "stock_transfer_items"."qty_sent"),
	CONSTRAINT "stock_transfer_items_loss_cost" CHECK ("stock_transfer_items"."loss_cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_transfers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "stock_transfers_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"status" "stock_transfer_status" DEFAULT 'draft' NOT NULL,
	"from_location_id" uuid NOT NULL,
	"to_location_id" uuid NOT NULL,
	"note" text,
	"loss_cost" bigint,
	"created_by" uuid NOT NULL,
	"shipped_by" uuid,
	"shipped_at" timestamp with time zone,
	"received_by" uuid,
	"received_at" timestamp with time zone,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"close_note" text,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_transfers_locations" CHECK ("stock_transfers"."from_location_id" <> "stock_transfers"."to_location_id"),
	CONSTRAINT "stock_transfers_loss_cost" CHECK ("stock_transfers"."loss_cost" >= 0),
	CONSTRAINT "stock_transfers_shipped_at" CHECK (("stock_transfers"."status" in ('shipped', 'received', 'closed')) = ("stock_transfers"."shipped_at" is not null)),
	CONSTRAINT "stock_transfers_received_at" CHECK (("stock_transfers"."status" in ('received', 'closed')) = ("stock_transfers"."received_at" is not null)),
	CONSTRAINT "stock_transfers_closed_at" CHECK (("stock_transfers"."status" = 'closed') = ("stock_transfers"."closed_at" is not null)),
	CONSTRAINT "stock_transfers_cancelled_at" CHECK (("stock_transfers"."status" = 'cancelled') = ("stock_transfers"."cancelled_at" is not null)),
	CONSTRAINT "stock_transfers_actors" CHECK (("stock_transfers"."shipped_at" is null) = ("stock_transfers"."shipped_by" is null) and ("stock_transfers"."received_at" is null) = ("stock_transfers"."received_by" is null) and ("stock_transfers"."closed_at" is null) = ("stock_transfers"."closed_by" is null)),
	CONSTRAINT "stock_transfers_loss_cost_set" CHECK (("stock_transfers"."received_at" is not null) = ("stock_transfers"."loss_cost" is not null))
);
--> statement-breakpoint
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_transfer_id_stock_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."stock_transfers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_out_movement_id_stock_movements_id_fk" FOREIGN KEY ("out_movement_id") REFERENCES "public"."stock_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_from_location_id_locations_id_fk" FOREIGN KEY ("from_location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_to_location_id_locations_id_fk" FOREIGN KEY ("to_location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_shipped_by_users_id_fk" FOREIGN KEY ("shipped_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_received_by_users_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfer_items_transfer_variant_unique" ON "stock_transfer_items" USING btree ("transfer_id","variant_id");--> statement-breakpoint
CREATE INDEX "stock_transfer_items_transfer_id_idx" ON "stock_transfer_items" USING btree ("transfer_id","position");--> statement-breakpoint
CREATE INDEX "stock_transfer_items_variant_id_idx" ON "stock_transfer_items" USING btree ("variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfer_items_out_movement_id_unique" ON "stock_transfer_items" USING btree ("out_movement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfers_number_unique" ON "stock_transfers" USING btree ("number");--> statement-breakpoint
CREATE INDEX "stock_transfers_from_location_id_idx" ON "stock_transfers" USING btree ("from_location_id","id");--> statement-breakpoint
CREATE INDEX "stock_transfers_to_location_id_idx" ON "stock_transfers" USING btree ("to_location_id","id");--> statement-breakpoint
CREATE INDEX "stock_transfers_status_id_idx" ON "stock_transfers" USING btree ("status","id");