CREATE TABLE "delivery_schedule" (
	"id" uuid PRIMARY KEY NOT NULL,
	"location_id" uuid NOT NULL,
	"weekday" smallint NOT NULL,
	"starts_at" time NOT NULL,
	"ends_at" time NOT NULL,
	"capacity" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_schedule_weekday" CHECK ("delivery_schedule"."weekday" between 1 and 7),
	CONSTRAINT "delivery_schedule_window" CHECK ("delivery_schedule"."starts_at" < "delivery_schedule"."ends_at"),
	CONSTRAINT "delivery_schedule_capacity" CHECK ("delivery_schedule"."capacity" between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "delivery_slots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"location_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"capacity" integer,
	"booked" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_slots_window" CHECK ("delivery_slots"."starts_at" < "delivery_slots"."ends_at"),
	CONSTRAINT "delivery_slots_capacity" CHECK ("delivery_slots"."capacity" is null or "delivery_slots"."capacity" between 0 and 1000),
	CONSTRAINT "delivery_slots_booked" CHECK ("delivery_slots"."booked" >= 0)
);
--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "delivery_slot_id" uuid;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "slot_start" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "slot_end" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "delivery_schedule" ADD CONSTRAINT "delivery_schedule_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_slots" ADD CONSTRAINT "delivery_slots_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_schedule_location_weekday_start_unique" ON "delivery_schedule" USING btree ("location_id","weekday","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_slots_location_starts_unique" ON "delivery_slots" USING btree ("location_id","starts_at");--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_delivery_slot_id_delivery_slots_id_fk" FOREIGN KEY ("delivery_slot_id") REFERENCES "public"."delivery_slots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shipments_delivery_slot_id_idx" ON "shipments" USING btree ("delivery_slot_id");--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_slot" CHECK (("shipments"."delivery_slot_id" is null) = ("shipments"."slot_start" is null) and ("shipments"."slot_start" is null) = ("shipments"."slot_end" is null) and ("shipments"."method" = 'courier' or "shipments"."slot_start" is null) and ("shipments"."slot_start" is null or "shipments"."slot_start" < "shipments"."slot_end"));