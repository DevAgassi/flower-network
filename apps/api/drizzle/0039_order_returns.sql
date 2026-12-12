CREATE TYPE "public"."return_authorization_state" AS ENUM('authorized', 'received', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."return_decision" AS ENUM('restock', 'write_off', 'not_returned');--> statement-breakpoint
CREATE TYPE "public"."return_reason" AS ENUM('quality', 'damaged', 'wrong_item', 'delivery_failed', 'changed_mind', 'other');--> statement-breakpoint
ALTER TYPE "public"."shipment_state" ADD VALUE 'returned';--> statement-breakpoint
ALTER TYPE "public"."order_shipment_state" ADD VALUE 'returned';--> statement-breakpoint
ALTER TYPE "public"."order_state" ADD VALUE 'returned';--> statement-breakpoint
ALTER TYPE "public"."state_change_entity" ADD VALUE 'return';--> statement-breakpoint
CREATE TABLE "return_authorizations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "return_authorizations_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"order_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"state" "return_authorization_state" DEFAULT 'authorized' NOT NULL,
	"reason" "return_reason" NOT NULL,
	"note" text,
	"total_cost" bigint,
	"created_by" uuid NOT NULL,
	"received_by" uuid,
	"received_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "return_authorizations_total_cost" CHECK ("return_authorizations"."total_cost" >= 0),
	CONSTRAINT "return_authorizations_received_fields" CHECK (("return_authorizations"."state" = 'received') = ("return_authorizations"."total_cost" is not null) and ("return_authorizations"."state" = 'received') = ("return_authorizations"."received_at" is not null) and ("return_authorizations"."state" = 'received') = ("return_authorizations"."received_by" is not null)),
	CONSTRAINT "return_authorizations_cancelled_at" CHECK (("return_authorizations"."state" = 'cancelled') = ("return_authorizations"."cancelled_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "return_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"return_authorization_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"order_item_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"decision" "return_decision" NOT NULL,
	"cost" bigint,
	CONSTRAINT "return_items_qty" CHECK ("return_items"."qty" > 0),
	CONSTRAINT "return_items_cost" CHECK ("return_items"."cost" >= 0)
);
--> statement-breakpoint
ALTER TABLE "return_authorizations" ADD CONSTRAINT "return_authorizations_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_authorizations" ADD CONSTRAINT "return_authorizations_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_authorizations" ADD CONSTRAINT "return_authorizations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_authorizations" ADD CONSTRAINT "return_authorizations_received_by_users_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_return_authorization_id_return_authorizations_id_fk" FOREIGN KEY ("return_authorization_id") REFERENCES "public"."return_authorizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "return_authorizations_number_unique" ON "return_authorizations" USING btree ("number");--> statement-breakpoint
CREATE INDEX "return_authorizations_order_id_idx" ON "return_authorizations" USING btree ("order_id","id");--> statement-breakpoint
CREATE INDEX "return_authorizations_location_id_idx" ON "return_authorizations" USING btree ("location_id","id");--> statement-breakpoint
CREATE INDEX "return_authorizations_state_id_idx" ON "return_authorizations" USING btree ("state","id");--> statement-breakpoint
CREATE UNIQUE INDEX "return_items_line_decision_unique" ON "return_items" USING btree ("return_authorization_id","order_item_id","decision");--> statement-breakpoint
CREATE INDEX "return_items_order_item_id_idx" ON "return_items" USING btree ("order_item_id");