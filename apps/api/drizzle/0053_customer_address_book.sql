CREATE TABLE "customer_addresses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"customer_id" uuid NOT NULL,
	"label" varchar(100),
	"address" varchar(500) NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_addresses_not_blank" CHECK (btrim("customer_addresses"."address") <> '' and btrim("customer_addresses"."label") <> ''),
	CONSTRAINT "customer_addresses_point" CHECK ("customer_addresses"."latitude" between -90 and 90 and "customer_addresses"."longitude" between -180 and 180)
);
--> statement-breakpoint
CREATE TABLE "customer_recipients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"customer_id" uuid NOT NULL,
	"name" varchar(200) NOT NULL,
	"phone" varchar(32) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_recipients_not_blank" CHECK (btrim("customer_recipients"."name") <> '' and btrim("customer_recipients"."phone") <> '')
);
--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_recipients" ADD CONSTRAINT "customer_recipients_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_addresses_customer_id_idx" ON "customer_addresses" USING btree ("customer_id","id");--> statement-breakpoint
CREATE INDEX "customer_recipients_customer_id_idx" ON "customer_recipients" USING btree ("customer_id","id");