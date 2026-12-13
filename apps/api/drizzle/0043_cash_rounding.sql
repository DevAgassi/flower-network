ALTER TABLE "fiscal_documents" ADD COLUMN "cash_rounding" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "cash_rounding" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "cash_rounding" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_operations" ADD COLUMN "cash_rounding" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD COLUMN "cash_rounding_step" integer;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "cash_rounding_step" integer;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_cash_rounding" CHECK ("fiscal_documents"."cash_rounding" = 0 or ("fiscal_documents"."kind" in ('sale', 'return') and "fiscal_documents"."method" = 'cash'));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_cash_rounding" CHECK ("payments"."cash_rounding" = 0 or "payments"."method" = 'pos_cash');--> statement-breakpoint
ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_cash_rounding" CHECK ("cash_operations"."cash_rounding" = 0 or ("cash_operations"."method" = 'cash' and "cash_operations"."kind"::text in ('payment', 'refund')));--> statement-breakpoint
ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_cash_due" CHECK ("cash_operations"."amount" + "cash_operations"."cash_rounding" > 0);--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_cash_rounding_step" CHECK ("cash_shifts"."cash_rounding_step" is null or "cash_shifts"."cash_rounding_step" > 1);--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_cash_rounding_step" CHECK ("settings"."cash_rounding_step" is null or "settings"."cash_rounding_step" > 1);