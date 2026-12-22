ALTER TABLE "customers" ALTER COLUMN "email" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "verified_phone" varchar(16);--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "contact_mobile" varchar(16);--> statement-breakpoint
CREATE INDEX "orders_contact_mobile_idx" ON "orders" USING btree ("contact_mobile");--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_verified_phone_unique" UNIQUE("verified_phone");--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_verified_phone_e164" CHECK ("customers"."verified_phone" ~ '^[+][1-9][0-9]{6,14}$');--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_has_login" CHECK ("customers"."email" is not null or "customers"."verified_phone" is not null);