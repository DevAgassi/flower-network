CREATE TABLE "taxon_photos" (
	"taxon_id" uuid PRIMARY KEY NOT NULL,
	"storage_key" varchar(300) NOT NULL,
	"content_type" varchar(100) NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"byte_size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "taxon_photos_key_format" CHECK ("taxon_photos"."storage_key" ~ '^media/'),
	CONSTRAINT "taxon_photos_size_positive" CHECK ("taxon_photos"."width" > 0 and "taxon_photos"."height" > 0 and "taxon_photos"."byte_size" > 0)
);
--> statement-breakpoint
ALTER TABLE "taxon_translations" ALTER COLUMN "name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "taxon_translations" ADD COLUMN "description" varchar(300);--> statement-breakpoint
ALTER TABLE "taxons" ADD COLUMN "description" varchar(300);--> statement-breakpoint
ALTER TABLE "taxon_photos" ADD CONSTRAINT "taxon_photos_taxon_id_taxons_id_fk" FOREIGN KEY ("taxon_id") REFERENCES "public"."taxons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "taxon_photos_storage_key_unique" ON "taxon_photos" USING btree ("storage_key");--> statement-breakpoint
ALTER TABLE "taxon_translations" ADD CONSTRAINT "taxon_translations_not_empty" CHECK (num_nonnulls("taxon_translations"."name", "taxon_translations"."description") > 0);--> statement-breakpoint
ALTER TABLE "taxon_translations" ADD CONSTRAINT "taxon_translations_description_not_blank" CHECK (btrim("taxon_translations"."description") <> '');--> statement-breakpoint
ALTER TABLE "taxons" ADD CONSTRAINT "taxons_description_not_blank" CHECK (btrim("taxons"."description") <> '');