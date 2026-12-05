ALTER TABLE "orders" ALTER COLUMN "contact_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "contact_phone" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "pos_sale_key" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_pos_sale_key_unique" ON "orders" USING btree ("pos_sale_key") WHERE "orders"."pos_sale_key" is not null;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_pos_sale_key" CHECK (("orders"."channel" = 'pos') = ("orders"."pos_sale_key" is not null));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_contact" CHECK ("orders"."channel" = 'pos' or ("orders"."contact_name" is not null and "orders"."contact_phone" is not null));