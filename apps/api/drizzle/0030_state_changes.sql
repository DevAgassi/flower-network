CREATE TYPE "public"."state_change_entity" AS ENUM('order', 'payment', 'shipment');--> statement-breakpoint
CREATE TABLE "state_changes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"entity_type" "state_change_entity" NOT NULL,
	"entity_id" uuid NOT NULL,
	"field" text NOT NULL,
	"previous_state" text,
	"next_state" text NOT NULL,
	"event" text,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "state_changes" ADD CONSTRAINT "state_changes_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "state_changes" ADD CONSTRAINT "state_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "state_changes_order_id_idx" ON "state_changes" USING btree ("order_id","id");--> statement-breakpoint
-- Backfill: one creation row per existing entity (ORD-05). PostgreSQL 17 has
-- no uuidv7(), so the ids are v7-shaped: the entity's creation time in the
-- first 48 bits, random bits after. They sort before every row written later
-- and in the order the entities were created, like application-made ids.
CREATE FUNCTION pg_temp.state_change_id(at timestamptz) RETURNS uuid AS $$
  SELECT encode(
    set_byte(
      overlay(
        uuid_send(gen_random_uuid())
        PLACING substring(int8send(floor(extract(epoch FROM at) * 1000)::bigint) FROM 3) FROM 1 FOR 6
      ),
      6,
      (get_byte(uuid_send(gen_random_uuid()), 6) & 15) | 112
    ),
    'hex'
  )::uuid
$$ LANGUAGE sql VOLATILE;--> statement-breakpoint
INSERT INTO "state_changes" ("id", "order_id", "entity_type", "entity_id", "field", "previous_state", "next_state", "event", "user_id", "created_at")
SELECT pg_temp.state_change_id(o."placed_at"), o."id", 'order', o."id", 'state', NULL, o."state"::text, NULL, NULL, now()
FROM "orders" o;--> statement-breakpoint
INSERT INTO "state_changes" ("id", "order_id", "entity_type", "entity_id", "field", "previous_state", "next_state", "event", "user_id", "created_at")
SELECT pg_temp.state_change_id(o."placed_at"), o."id", 'order', o."id", 'payment_state', NULL, o."payment_state"::text, NULL, NULL, now()
FROM "orders" o;--> statement-breakpoint
INSERT INTO "state_changes" ("id", "order_id", "entity_type", "entity_id", "field", "previous_state", "next_state", "event", "user_id", "created_at")
SELECT pg_temp.state_change_id(p."created_at"), p."order_id", 'payment', p."id", 'state', NULL, p."state"::text, NULL, NULL, now()
FROM "payments" p;--> statement-breakpoint
INSERT INTO "state_changes" ("id", "order_id", "entity_type", "entity_id", "field", "previous_state", "next_state", "event", "user_id", "created_at")
SELECT pg_temp.state_change_id(s."created_at"), s."order_id", 'shipment', s."id", 'state', NULL, s."state"::text, NULL, NULL, now()
FROM "shipments" s;
