CREATE TYPE "public"."stock_reconciliation_status" AS ENUM('clean', 'mismatch', 'failed');--> statement-breakpoint
CREATE TABLE "stock_reconciliations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"status" "stock_reconciliation_status" NOT NULL,
	"checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" varchar(1000),
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL
);
