CREATE TYPE "public"."cash_operation_kind" AS ENUM('payment', 'cash_in', 'cash_out');--> statement-breakpoint
CREATE TYPE "public"."cash_operation_method" AS ENUM('cash', 'card');--> statement-breakpoint
CREATE TABLE "cash_operations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"shift_id" uuid NOT NULL,
	"kind" "cash_operation_kind" NOT NULL,
	"method" "cash_operation_method" NOT NULL,
	"amount" bigint NOT NULL,
	"payment_id" uuid,
	"order_id" uuid,
	"reason" varchar(200),
	"idempotency_key" uuid,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_operations_amount" CHECK ("cash_operations"."amount" > 0),
	CONSTRAINT "cash_operations_payment_links" CHECK (("cash_operations"."kind" = 'payment') = ("cash_operations"."payment_id" is not null and "cash_operations"."order_id" is not null)
        and ("cash_operations"."kind" = 'payment' or ("cash_operations"."payment_id" is null and "cash_operations"."order_id" is null))),
	CONSTRAINT "cash_operations_manual" CHECK ("cash_operations"."kind" = 'payment' or (
        "cash_operations"."method" = 'cash'
        and "cash_operations"."reason" is not null
        and char_length("cash_operations"."reason") between 1 and 200
        and "cash_operations"."idempotency_key" is not null
      ))
);
--> statement-breakpoint
CREATE TABLE "cash_shifts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"location_id" uuid NOT NULL,
	"opened_by" uuid NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"opening_cash" bigint NOT NULL,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"expected_cash" bigint,
	"counted_cash" bigint,
	"close_note" varchar(500),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_shifts_close_columns" CHECK (("cash_shifts"."closed_by" is null) = ("cash_shifts"."closed_at" is null)
        and ("cash_shifts"."expected_cash" is null) = ("cash_shifts"."closed_at" is null)
        and ("cash_shifts"."counted_cash" is null) = ("cash_shifts"."closed_at" is null)),
	CONSTRAINT "cash_shifts_amounts" CHECK ("cash_shifts"."opening_cash" >= 0 and coalesce("cash_shifts"."expected_cash", 0) >= 0 and coalesce("cash_shifts"."counted_cash", 0) >= 0)
);
--> statement-breakpoint
ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_shift_id_cash_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."cash_shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_opened_by_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cash_operations_shift_id_idx" ON "cash_operations" USING btree ("shift_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_operations_payment_id_unique" ON "cash_operations" USING btree ("payment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_operations_idempotency_key_unique" ON "cash_operations" USING btree ("idempotency_key") WHERE "cash_operations"."idempotency_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_shifts_one_open_per_location" ON "cash_shifts" USING btree ("location_id") WHERE "cash_shifts"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "cash_shifts_location_id_idx" ON "cash_shifts" USING btree ("location_id","id");