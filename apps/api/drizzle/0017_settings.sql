CREATE TABLE "settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"singleton" boolean DEFAULT true NOT NULL,
	"currency" char(3) NOT NULL,
	"country" char(2) NOT NULL,
	"time_zone" text NOT NULL,
	"default_locale" text,
	"configured_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "settings_singleton_unique" UNIQUE("singleton"),
	CONSTRAINT "settings_singleton" CHECK ("settings"."singleton")
);
--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
INSERT INTO "settings" ("id", "currency", "country", "time_zone", "default_locale", "configured_at")
VALUES ('0190a000-0000-7000-8000-000000000001', 'UAH', 'UA', 'Europe/Kyiv', NULL, NULL);
