CREATE TABLE "holiday_translations" (
	"holiday_id" uuid NOT NULL,
	"locale" varchar(35) NOT NULL,
	"name" varchar(100),
	"description" varchar(300),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "holiday_translations_holiday_id_locale_pk" PRIMARY KEY("holiday_id","locale")
);
--> statement-breakpoint
CREATE TABLE "holidays" (
	"id" uuid PRIMARY KEY NOT NULL,
	"country" char(2) NOT NULL,
	"code" varchar(50),
	"name" varchar(100) NOT NULL,
	"description" varchar(300),
	"rule" jsonb NOT NULL,
	"taxon_id" uuid,
	"article_id" uuid,
	"shown" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "holidays_name_not_blank" CHECK (btrim("holidays"."name") <> '')
);
--> statement-breakpoint
ALTER TABLE "holiday_translations" ADD CONSTRAINT "holiday_translations_holiday_id_holidays_id_fk" FOREIGN KEY ("holiday_id") REFERENCES "public"."holidays"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_taxon_id_taxons_id_fk" FOREIGN KEY ("taxon_id") REFERENCES "public"."taxons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_article_id_content_pages_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."content_pages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "holidays_country_code_unique" ON "holidays" USING btree ("country","code");--> statement-breakpoint
CREATE INDEX "holidays_taxon_idx" ON "holidays" USING btree ("taxon_id");--> statement-breakpoint
CREATE INDEX "holidays_article_idx" ON "holidays" USING btree ("article_id");