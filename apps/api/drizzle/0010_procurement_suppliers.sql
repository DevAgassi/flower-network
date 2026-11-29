CREATE TYPE "public"."supplier_status" AS ENUM('active', 'archived');--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" varchar(200) NOT NULL,
	"status" "supplier_status" DEFAULT 'active' NOT NULL,
	"tax_id" varchar(10),
	"contact_name" varchar(200),
	"phone" varchar(32),
	"email" varchar(254),
	"address" varchar(500),
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_tax_id_format" CHECK ("suppliers"."tax_id" ~ '^[0-9]{8}([0-9]{2})?$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_name_unique" ON "suppliers" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_tax_id_unique" ON "suppliers" USING btree ("tax_id") WHERE "suppliers"."tax_id" is not null;