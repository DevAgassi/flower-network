CREATE TYPE "public"."content_kind" AS ENUM('page', 'article', 'news');--> statement-breakpoint
CREATE TYPE "public"."content_topic_kind" AS ENUM('rubric', 'tag');--> statement-breakpoint
CREATE TABLE "content_page_products" (
	"page_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "content_page_products_page_id_product_id_pk" PRIMARY KEY("page_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "content_page_tags" (
	"page_id" uuid NOT NULL,
	"topic_id" uuid NOT NULL,
	CONSTRAINT "content_page_tags_page_id_topic_id_pk" PRIMARY KEY("page_id","topic_id")
);
--> statement-breakpoint
CREATE TABLE "content_page_taxons" (
	"page_id" uuid NOT NULL,
	"taxon_id" uuid NOT NULL,
	CONSTRAINT "content_page_taxons_page_id_taxon_id_pk" PRIMARY KEY("page_id","taxon_id")
);
--> statement-breakpoint
CREATE TABLE "content_topic_translations" (
	"topic_id" uuid NOT NULL,
	"locale" varchar(35) NOT NULL,
	"name" varchar(100) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_topic_translations_topic_id_locale_pk" PRIMARY KEY("topic_id","locale"),
	CONSTRAINT "content_topic_translations_name_not_blank" CHECK (btrim("content_topic_translations"."name") <> '')
);
--> statement-breakpoint
CREATE TABLE "content_topics" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" "content_topic_kind" NOT NULL,
	"slug" varchar(100) NOT NULL,
	"name" varchar(100) NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_topics_slug_format" CHECK ("content_topics"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "content_topics_name_not_blank" CHECK (btrim("content_topics"."name") <> ''),
	CONSTRAINT "content_topics_position_range" CHECK ("content_topics"."position" >= 0)
);
--> statement-breakpoint
DROP INDEX "content_pages_slug_unique";--> statement-breakpoint
ALTER TABLE "content_pages" ADD COLUMN "kind" "content_kind" DEFAULT 'page' NOT NULL;--> statement-breakpoint
ALTER TABLE "content_pages" ADD COLUMN "rubric_id" uuid;--> statement-breakpoint
ALTER TABLE "content_page_products" ADD CONSTRAINT "content_page_products_page_id_content_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."content_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_page_products" ADD CONSTRAINT "content_page_products_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_page_tags" ADD CONSTRAINT "content_page_tags_page_id_content_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."content_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_page_tags" ADD CONSTRAINT "content_page_tags_topic_id_content_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."content_topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_page_taxons" ADD CONSTRAINT "content_page_taxons_page_id_content_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."content_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_page_taxons" ADD CONSTRAINT "content_page_taxons_taxon_id_taxons_id_fk" FOREIGN KEY ("taxon_id") REFERENCES "public"."taxons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_topic_translations" ADD CONSTRAINT "content_topic_translations_topic_id_content_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."content_topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_page_products_product_idx" ON "content_page_products" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "content_page_tags_topic_idx" ON "content_page_tags" USING btree ("topic_id");--> statement-breakpoint
CREATE INDEX "content_page_taxons_taxon_idx" ON "content_page_taxons" USING btree ("taxon_id");--> statement-breakpoint
CREATE UNIQUE INDEX "content_topics_kind_slug_unique" ON "content_topics" USING btree ("kind","slug");--> statement-breakpoint
ALTER TABLE "content_pages" ADD CONSTRAINT "content_pages_rubric_id_content_topics_id_fk" FOREIGN KEY ("rubric_id") REFERENCES "public"."content_topics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "content_pages_kind_slug_unique" ON "content_pages" USING btree ("kind","slug");--> statement-breakpoint
CREATE INDEX "content_pages_rubric_idx" ON "content_pages" USING btree ("rubric_id");--> statement-breakpoint
ALTER TABLE "content_pages" ADD CONSTRAINT "content_pages_rubric_of_article" CHECK (("content_pages"."kind" = 'article') = ("content_pages"."rubric_id" is not null));--> statement-breakpoint
ALTER TABLE "content_pages" ADD CONSTRAINT "content_pages_footer_only_pages" CHECK ("content_pages"."kind" = 'page' or "content_pages"."footer_position" is null);