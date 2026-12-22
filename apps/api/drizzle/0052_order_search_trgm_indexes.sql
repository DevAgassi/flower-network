CREATE INDEX "orders_number_trgm_idx" ON "orders" USING gin ("number" gin_trgm_ops) WITH (fastupdate=false);--> statement-breakpoint
CREATE INDEX "orders_contact_name_trgm_idx" ON "orders" USING gin ("contact_name" gin_trgm_ops) WITH (fastupdate=false);--> statement-breakpoint
CREATE INDEX "orders_contact_email_trgm_idx" ON "orders" USING gin ("contact_email" gin_trgm_ops) WITH (fastupdate=false);--> statement-breakpoint
CREATE INDEX "orders_contact_phone_trgm_idx" ON "orders" USING gin (regexp_replace("contact_phone", '[^0-9]', '', 'g') gin_trgm_ops) WITH (fastupdate=false);