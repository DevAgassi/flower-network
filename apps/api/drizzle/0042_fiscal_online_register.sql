CREATE TYPE "public"."fiscal_register" AS ENUM('counter', 'online');--> statement-breakpoint
CREATE TABLE "fiscal_online_shifts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"provider" varchar(30) NOT NULL,
	"business_day" date NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "fiscal_online_shifts_closed" CHECK ("fiscal_online_shifts"."closed_at" is null or "fiscal_online_shifts"."closed_at" >= "fiscal_online_shifts"."opened_at")
);
--> statement-breakpoint
ALTER TABLE "fiscal_documents" DROP CONSTRAINT "fiscal_documents_links";--> statement-breakpoint
DROP INDEX "fiscal_documents_pending_queue_idx";--> statement-breakpoint
ALTER TABLE "fiscal_documents" ALTER COLUMN "location_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ALTER COLUMN "cash_shift_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD COLUMN "register" "fiscal_register" DEFAULT 'counter' NOT NULL;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD COLUMN "online_shift_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_online_shifts_one_open" ON "fiscal_online_shifts" USING btree (("closed_at" is null)) WHERE "fiscal_online_shifts"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "fiscal_online_shifts_opened_at_idx" ON "fiscal_online_shifts" USING btree ("opened_at");--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_online_shift_id_fiscal_online_shifts_id_fk" FOREIGN KEY ("online_shift_id") REFERENCES "public"."fiscal_online_shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_documents_online_shift_open_unique" ON "fiscal_documents" USING btree ("online_shift_id") WHERE "fiscal_documents"."kind" = 'shift_open';--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_documents_online_shift_close_unique" ON "fiscal_documents" USING btree ("online_shift_id") WHERE "fiscal_documents"."kind" = 'shift_close';--> statement-breakpoint
CREATE INDEX "fiscal_documents_online_pending_queue_idx" ON "fiscal_documents" USING btree ("seq") WHERE "fiscal_documents"."state" = 'pending' and "fiscal_documents"."register" = 'online';--> statement-breakpoint
CREATE INDEX "fiscal_documents_online_shift_idx" ON "fiscal_documents" USING btree ("online_shift_id","seq");--> statement-breakpoint
CREATE INDEX "fiscal_documents_pending_queue_idx" ON "fiscal_documents" USING btree ("location_id","seq") WHERE "fiscal_documents"."state" = 'pending' and "fiscal_documents"."register" = 'counter';--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_register" CHECK (case "fiscal_documents"."register"
        when 'counter' then "fiscal_documents"."location_id" is not null and "fiscal_documents"."cash_shift_id" is not null and "fiscal_documents"."online_shift_id" is null and "fiscal_documents"."user_id" is not null
          and ("fiscal_documents"."kind" not in ('sale', 'return') or "fiscal_documents"."cash_operation_id" is not null)
        else "fiscal_documents"."cash_shift_id" is null and "fiscal_documents"."online_shift_id" is not null and "fiscal_documents"."cash_operation_id" is null
          and "fiscal_documents"."kind" in ('shift_open', 'sale', 'return', 'shift_close')
          and ("fiscal_documents"."location_id" is null) = ("fiscal_documents"."kind" in ('shift_open', 'shift_close'))
      end);--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_links" CHECK (case "fiscal_documents"."kind"
        when 'sale' then "fiscal_documents"."order_id" is not null and "fiscal_documents"."payment_id" is not null and "fiscal_documents"."refund_id" is null
        when 'return' then "fiscal_documents"."order_id" is not null and "fiscal_documents"."payment_id" is not null and "fiscal_documents"."refund_id" is not null
        when 'cash_in' then "fiscal_documents"."order_id" is null and "fiscal_documents"."payment_id" is null and "fiscal_documents"."refund_id" is null and "fiscal_documents"."cash_operation_id" is not null
        when 'cash_out' then "fiscal_documents"."order_id" is null and "fiscal_documents"."payment_id" is null and "fiscal_documents"."refund_id" is null and "fiscal_documents"."cash_operation_id" is not null
        else "fiscal_documents"."order_id" is null and "fiscal_documents"."payment_id" is null and "fiscal_documents"."refund_id" is null and "fiscal_documents"."cash_operation_id" is null
      end);