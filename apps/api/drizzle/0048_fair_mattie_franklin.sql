CREATE TABLE "analytics_view_refreshes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"view_name" varchar(63) NOT NULL,
	"refreshed_at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL,
	CONSTRAINT "analytics_view_refreshes_duration_ms" CHECK ("analytics_view_refreshes"."duration_ms" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "analytics_view_refreshes_view_name_unique" ON "analytics_view_refreshes" USING btree ("view_name");