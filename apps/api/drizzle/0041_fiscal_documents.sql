CREATE TYPE "public"."fiscal_document_kind" AS ENUM('shift_open', 'sale', 'return', 'cash_in', 'cash_out', 'shift_close');--> statement-breakpoint
CREATE TYPE "public"."fiscal_document_state" AS ENUM('pending', 'registered', 'failed');--> statement-breakpoint
CREATE TYPE "public"."fiscal_payment_method" AS ENUM('cash', 'card');--> statement-breakpoint
CREATE TABLE "fiscal_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "fiscal_documents_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"location_id" uuid NOT NULL,
	"cash_shift_id" uuid NOT NULL,
	"kind" "fiscal_document_kind" NOT NULL,
	"state" "fiscal_document_state" DEFAULT 'pending' NOT NULL,
	"provider" varchar(30) NOT NULL,
	"method" "fiscal_payment_method",
	"amount" bigint,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"order_id" uuid,
	"payment_id" uuid,
	"refund_id" uuid,
	"cash_operation_id" uuid,
	"related_document_id" uuid,
	"user_id" uuid NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"fiscal_number" varchar(64),
	"provider_ref" varchar(128),
	"receipt_url" text,
	"registered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fiscal_documents_registered" CHECK (("fiscal_documents"."state" = 'registered') = ("fiscal_documents"."registered_at" is not null and "fiscal_documents"."fiscal_number" is not null and "fiscal_documents"."provider_ref" is not null)),
	CONSTRAINT "fiscal_documents_failed" CHECK ("fiscal_documents"."state" <> 'failed' or "fiscal_documents"."last_error" is not null),
	CONSTRAINT "fiscal_documents_attempts" CHECK ("fiscal_documents"."attempts" >= 0),
	CONSTRAINT "fiscal_documents_amount" CHECK (case when "fiscal_documents"."kind" in ('shift_open', 'shift_close') then "fiscal_documents"."amount" is null else "fiscal_documents"."amount" is not null and "fiscal_documents"."amount" > 0 end),
	CONSTRAINT "fiscal_documents_method" CHECK (("fiscal_documents"."kind" in ('sale', 'return')) = ("fiscal_documents"."method" is not null)),
	CONSTRAINT "fiscal_documents_links" CHECK (case "fiscal_documents"."kind"
        when 'sale' then "fiscal_documents"."order_id" is not null and "fiscal_documents"."payment_id" is not null and "fiscal_documents"."refund_id" is null and "fiscal_documents"."cash_operation_id" is not null
        when 'return' then "fiscal_documents"."order_id" is not null and "fiscal_documents"."payment_id" is not null and "fiscal_documents"."refund_id" is not null and "fiscal_documents"."cash_operation_id" is not null
        when 'cash_in' then "fiscal_documents"."order_id" is null and "fiscal_documents"."payment_id" is null and "fiscal_documents"."refund_id" is null and "fiscal_documents"."cash_operation_id" is not null
        when 'cash_out' then "fiscal_documents"."order_id" is null and "fiscal_documents"."payment_id" is null and "fiscal_documents"."refund_id" is null and "fiscal_documents"."cash_operation_id" is not null
        else "fiscal_documents"."order_id" is null and "fiscal_documents"."payment_id" is null and "fiscal_documents"."refund_id" is null and "fiscal_documents"."cash_operation_id" is null
      end),
	CONSTRAINT "fiscal_documents_related" CHECK ("fiscal_documents"."related_document_id" is null or "fiscal_documents"."kind" = 'return')
);
--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_cash_shift_id_cash_shifts_id_fk" FOREIGN KEY ("cash_shift_id") REFERENCES "public"."cash_shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_refund_id_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_cash_operation_id_cash_operations_id_fk" FOREIGN KEY ("cash_operation_id") REFERENCES "public"."cash_operations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_related_document_id_fiscal_documents_id_fk" FOREIGN KEY ("related_document_id") REFERENCES "public"."fiscal_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_documents_seq_unique" ON "fiscal_documents" USING btree ("seq");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_documents_shift_open_unique" ON "fiscal_documents" USING btree ("cash_shift_id") WHERE "fiscal_documents"."kind" = 'shift_open';--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_documents_shift_close_unique" ON "fiscal_documents" USING btree ("cash_shift_id") WHERE "fiscal_documents"."kind" = 'shift_close';--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_documents_sale_payment_unique" ON "fiscal_documents" USING btree ("payment_id") WHERE "fiscal_documents"."kind" = 'sale';--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_documents_refund_unique" ON "fiscal_documents" USING btree ("refund_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_documents_cash_operation_unique" ON "fiscal_documents" USING btree ("cash_operation_id");--> statement-breakpoint
CREATE INDEX "fiscal_documents_pending_queue_idx" ON "fiscal_documents" USING btree ("location_id","seq") WHERE "fiscal_documents"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "fiscal_documents_pending_due_idx" ON "fiscal_documents" USING btree ("next_attempt_at") WHERE "fiscal_documents"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "fiscal_documents_location_id_idx" ON "fiscal_documents" USING btree ("location_id","id");--> statement-breakpoint
CREATE INDEX "fiscal_documents_cash_shift_idx" ON "fiscal_documents" USING btree ("cash_shift_id","seq");--> statement-breakpoint
CREATE INDEX "fiscal_documents_order_idx" ON "fiscal_documents" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "fiscal_documents_payment_idx" ON "fiscal_documents" USING btree ("payment_id");