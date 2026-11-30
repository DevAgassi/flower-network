CREATE TABLE "option_type_translations" (
	"option_type_id" uuid NOT NULL,
	"locale" varchar(35) NOT NULL,
	"name" varchar(100) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "option_type_translations_option_type_id_locale_pk" PRIMARY KEY("option_type_id","locale"),
	CONSTRAINT "option_type_translations_name_not_blank" CHECK (btrim("option_type_translations"."name") <> '')
);
--> statement-breakpoint
CREATE TABLE "option_value_translations" (
	"option_value_id" uuid NOT NULL,
	"locale" varchar(35) NOT NULL,
	"name" varchar(100) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "option_value_translations_option_value_id_locale_pk" PRIMARY KEY("option_value_id","locale"),
	CONSTRAINT "option_value_translations_name_not_blank" CHECK (btrim("option_value_translations"."name") <> '')
);
--> statement-breakpoint
CREATE TABLE "product_media_translations" (
	"media_id" uuid NOT NULL,
	"locale" varchar(35) NOT NULL,
	"alt" varchar(300) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_media_translations_media_id_locale_pk" PRIMARY KEY("media_id","locale"),
	CONSTRAINT "product_media_translations_alt_not_blank" CHECK (btrim("product_media_translations"."alt") <> '')
);
--> statement-breakpoint
CREATE TABLE "product_translations" (
	"product_id" uuid NOT NULL,
	"locale" varchar(35) NOT NULL,
	"name" varchar(200),
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_translations_product_id_locale_pk" PRIMARY KEY("product_id","locale"),
	CONSTRAINT "product_translations_not_empty" CHECK (num_nonnulls("product_translations"."name", "product_translations"."description") > 0),
	CONSTRAINT "product_translations_name_not_blank" CHECK (btrim("product_translations"."name") <> '')
);
--> statement-breakpoint
CREATE TABLE "taxon_translations" (
	"taxon_id" uuid NOT NULL,
	"locale" varchar(35) NOT NULL,
	"name" varchar(100) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "taxon_translations_taxon_id_locale_pk" PRIMARY KEY("taxon_id","locale"),
	CONSTRAINT "taxon_translations_name_not_blank" CHECK (btrim("taxon_translations"."name") <> '')
);
--> statement-breakpoint
CREATE TABLE "taxonomy_translations" (
	"taxonomy_id" uuid NOT NULL,
	"locale" varchar(35) NOT NULL,
	"name" varchar(100) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "taxonomy_translations_taxonomy_id_locale_pk" PRIMARY KEY("taxonomy_id","locale"),
	CONSTRAINT "taxonomy_translations_name_not_blank" CHECK (btrim("taxonomy_translations"."name") <> '')
);
--> statement-breakpoint
CREATE TABLE "location_translations" (
	"location_id" uuid NOT NULL,
	"locale" varchar(35) NOT NULL,
	"name" varchar(200),
	"address" varchar(500),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "location_translations_location_id_locale_pk" PRIMARY KEY("location_id","locale"),
	CONSTRAINT "location_translations_not_empty" CHECK (num_nonnulls("location_translations"."name", "location_translations"."address") > 0),
	CONSTRAINT "location_translations_not_blank" CHECK (btrim("location_translations"."name") <> '' and btrim("location_translations"."address") <> '')
);
--> statement-breakpoint
ALTER TABLE "option_type_translations" ADD CONSTRAINT "option_type_translations_option_type_id_option_types_id_fk" FOREIGN KEY ("option_type_id") REFERENCES "public"."option_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_value_translations" ADD CONSTRAINT "option_value_translations_option_value_id_option_values_id_fk" FOREIGN KEY ("option_value_id") REFERENCES "public"."option_values"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_media_translations" ADD CONSTRAINT "product_media_translations_media_id_product_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."product_media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_translations" ADD CONSTRAINT "product_translations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taxon_translations" ADD CONSTRAINT "taxon_translations_taxon_id_taxons_id_fk" FOREIGN KEY ("taxon_id") REFERENCES "public"."taxons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taxonomy_translations" ADD CONSTRAINT "taxonomy_translations_taxonomy_id_taxonomies_id_fk" FOREIGN KEY ("taxonomy_id") REFERENCES "public"."taxonomies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_translations" ADD CONSTRAINT "location_translations_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE cascade ON UPDATE no action;