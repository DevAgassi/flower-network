ALTER TABLE "shipments" ADD COLUMN "recipient_name" varchar(200);--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "recipient_phone" varchar(32);--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "card_message" varchar(500);--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "is_anonymous" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_recipient" CHECK (("shipments"."recipient_name" is null) = ("shipments"."recipient_phone" is null) and coalesce(length(trim("shipments"."recipient_name")), 1) > 0 and coalesce(length(trim("shipments"."recipient_phone")), 1) > 0 and coalesce(length(trim("shipments"."card_message")), 1) > 0 and (not "shipments"."is_anonymous" or "shipments"."recipient_name" is not null));