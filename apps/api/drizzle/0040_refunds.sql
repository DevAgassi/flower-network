CREATE TYPE "public"."refund_reason" AS ENUM('return', 'order_cancelled', 'overpayment', 'compensation');--> statement-breakpoint
CREATE TYPE "public"."refund_state" AS ENUM('pending', 'completed', 'failed');--> statement-breakpoint
ALTER TYPE "public"."cash_operation_kind" ADD VALUE 'refund';--> statement-breakpoint
ALTER TYPE "public"."state_change_entity" ADD VALUE 'refund';--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "refunds_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"order_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"return_authorization_id" uuid,
	"amount" bigint NOT NULL,
	"reason" "refund_reason" NOT NULL,
	"note" varchar(500),
	"state" "refund_state" DEFAULT 'pending' NOT NULL,
	"provider" varchar(50) NOT NULL,
	"provider_ref" varchar(200),
	"failure_reason" varchar(500),
	"resolution_note" varchar(500),
	"idempotency_key" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"resolved_by" uuid,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_amount" CHECK ("refunds"."amount" > 0),
	CONSTRAINT "refunds_settled" CHECK (("refunds"."state" = 'pending') = ("refunds"."settled_at" is null)),
	CONSTRAINT "refunds_return_link" CHECK (("refunds"."reason" = 'return') = ("refunds"."return_authorization_id" is not null)),
	CONSTRAINT "refunds_failure_reason" CHECK (("refunds"."state" = 'failed') = ("refunds"."failure_reason" is not null)),
	CONSTRAINT "refunds_compensation_note" CHECK ("refunds"."reason" <> 'compensation' or "refunds"."note" is not null)
);
--> statement-breakpoint
ALTER TABLE "cash_operations" DROP CONSTRAINT "cash_operations_payment_links";--> statement-breakpoint
ALTER TABLE "cash_operations" DROP CONSTRAINT "cash_operations_manual";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "refund_total" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_operations" ADD COLUMN "refund_id" uuid;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_return_authorization_id_return_authorizations_id_fk" FOREIGN KEY ("return_authorization_id") REFERENCES "public"."return_authorizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_number_unique" ON "refunds" USING btree ("number");--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_idempotency_key_unique" ON "refunds" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "refunds_order_id_idx" ON "refunds" USING btree ("order_id","id");--> statement-breakpoint
CREATE INDEX "refunds_location_id_idx" ON "refunds" USING btree ("location_id","id");--> statement-breakpoint
CREATE INDEX "refunds_payment_id_idx" ON "refunds" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "refunds_state_id_idx" ON "refunds" USING btree ("state","id");--> statement-breakpoint
CREATE INDEX "refunds_return_authorization_id_idx" ON "refunds" USING btree ("return_authorization_id");--> statement-breakpoint
ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_refund_id_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_operations_refund_id_unique" ON "cash_operations" USING btree ("refund_id") WHERE "cash_operations"."refund_id" is not null;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_refund_total" CHECK ("orders"."refund_total" >= 0 and "orders"."refund_total" <= "orders"."payment_total");--> statement-breakpoint
ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_payment_links" CHECK (("cash_operations"."kind"::text = 'payment') = ("cash_operations"."payment_id" is not null and "cash_operations"."order_id" is not null)
        and ("cash_operations"."kind"::text = 'refund') = ("cash_operations"."refund_id" is not null and "cash_operations"."order_id" is not null)
        and ("cash_operations"."kind"::text in ('payment', 'refund') or ("cash_operations"."payment_id" is null and "cash_operations"."order_id" is null))
        and ("cash_operations"."kind"::text = 'payment' or "cash_operations"."payment_id" is null)
        and ("cash_operations"."kind"::text = 'refund' or "cash_operations"."refund_id" is null));--> statement-breakpoint
ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_manual" CHECK ("cash_operations"."kind"::text in ('payment', 'refund') or (
        "cash_operations"."method" = 'cash'
        and "cash_operations"."reason" is not null
        and char_length("cash_operations"."reason") between 1 and 200
        and "cash_operations"."idempotency_key" is not null
      ));