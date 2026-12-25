CREATE TYPE "public"."manual_adjustment_reason" AS ENUM('regular_customer', 'quality', 'apology', 'other', 'florist_fee');--> statement-breakpoint
CREATE TABLE "pos_discount_approvals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"location_id" uuid NOT NULL,
	"cashier_id" uuid NOT NULL,
	"approver_id" uuid NOT NULL,
	"max_percent" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"order_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_discount_approvals_max_percent" CHECK ("pos_discount_approvals"."max_percent" between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD COLUMN "reason" "manual_adjustment_reason";--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD COLUMN "note" varchar(200);--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD COLUMN "approved_by" uuid;--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD COLUMN "limit_percent" integer;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "pos_discount_limit_percent" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "pos_discount_approvals" ADD CONSTRAINT "pos_discount_approvals_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_discount_approvals" ADD CONSTRAINT "pos_discount_approvals_cashier_id_users_id_fk" FOREIGN KEY ("cashier_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_discount_approvals" ADD CONSTRAINT "pos_discount_approvals_approver_id_users_id_fk" FOREIGN KEY ("approver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_discount_approvals" ADD CONSTRAINT "pos_discount_approvals_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pos_discount_approvals_order_id_unique" ON "pos_discount_approvals" USING btree ("order_id");--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD CONSTRAINT "order_adjustments_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD CONSTRAINT "order_adjustments_manual_reason" CHECK (("order_adjustments"."reason" is null or "order_adjustments"."source_type" = 'manual')
        and ("order_adjustments"."note" is null or "order_adjustments"."reason" is not null)
        and ("order_adjustments"."reason" is distinct from 'other' or "order_adjustments"."note" is not null)
        and ("order_adjustments"."approved_by" is null or "order_adjustments"."limit_percent" is not null)
        and ("order_adjustments"."limit_percent" is not null) = ("order_adjustments"."reason" is not null and "order_adjustments"."reason" <> 'florist_fee')
        and ("order_adjustments"."limit_percent" is null or "order_adjustments"."limit_percent" between 0 and 100));--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD CONSTRAINT "order_adjustments_reason_sign" CHECK ("order_adjustments"."reason" is null or case when "order_adjustments"."reason" = 'florist_fee' then "order_adjustments"."requested_amount" > 0 and "order_adjustments"."order_item_id" is not null else "order_adjustments"."requested_amount" < 0 end);--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_pos_discount_limit_percent" CHECK ("settings"."pos_discount_limit_percent" between 0 and 100);