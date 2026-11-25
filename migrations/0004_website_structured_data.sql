CREATE TABLE "website_pages_structured_data_faq" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"question" text,
	"answer" text
);
--> statement-breakpoint
CREATE TABLE "website_pages_structured_data_faq_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"question" text,
	"answer" text
);
--> statement-breakpoint
CREATE TABLE "website_pages_versions_structured_data_faq" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"question" text,
	"answer" text
);
--> statement-breakpoint
CREATE TABLE "website_pages_versions_structured_data_faq_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"question" text,
	"answer" text
);
--> statement-breakpoint
ALTER TABLE "website_pages" ADD COLUMN "structured_data_article" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "website_pages" ADD COLUMN "structured_data_article_author" text;--> statement-breakpoint
ALTER TABLE "website_pages" ADD COLUMN "structured_data_breadcrumb" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "website_pages" ADD COLUMN "structured_data_application" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "website_pages" ADD COLUMN "structured_data_application_category" text;--> statement-breakpoint
ALTER TABLE "website_pages" ADD COLUMN "structured_data_application_system" text;--> statement-breakpoint
ALTER TABLE "website_pages" ADD COLUMN "structured_data_application_price_cents" integer;--> statement-breakpoint
ALTER TABLE "website_pages" ADD COLUMN "structured_data_application_currency" text;--> statement-breakpoint
ALTER TABLE "website_pages_locales" ADD COLUMN "structured_data_article_author" text;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD COLUMN "structured_data_article" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD COLUMN "structured_data_article_author" text;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD COLUMN "structured_data_breadcrumb" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD COLUMN "structured_data_application" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD COLUMN "structured_data_application_category" text;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD COLUMN "structured_data_application_system" text;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD COLUMN "structured_data_application_price_cents" integer;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD COLUMN "structured_data_application_currency" text;--> statement-breakpoint
ALTER TABLE "website_pages_versions_locales" ADD COLUMN "structured_data_article_author" text;--> statement-breakpoint
ALTER TABLE "website_pages_structured_data_faq" ADD CONSTRAINT "website_pages_structured_data_faq_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages_structured_data_faq_locales" ADD CONSTRAINT "website_pages_structured_data_faq_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_pages_structured_data_faq"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages_versions_structured_data_faq" ADD CONSTRAINT "website_pages_versions_structured_data_faq_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_pages_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages_versions_structured_data_faq_locales" ADD CONSTRAINT "website_pages_versions_structured_data_faq_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_pages_versions_structured_data_faq"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "website_pages_structured_data_faq_parent_idx" ON "website_pages_structured_data_faq" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "website_pages_structured_data_faq_locales_parent_locale_unique" ON "website_pages_structured_data_faq_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "website_pages_versions_structured_data_faq_parent_idx" ON "website_pages_versions_structured_data_faq" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "website_pages_versions_structured_data_faq_locales_par_59701fdf" ON "website_pages_versions_structured_data_faq_locales" USING btree ("parent_id","locale");--> statement-breakpoint
ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_structured_data_application_category_check" CHECK ("website_pages"."structured_data_application_category" in ('BusinessApplication', 'DeveloperApplication', 'MultimediaApplication', 'UtilitiesApplication', 'WebApplication'));--> statement-breakpoint
ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_structured_data_application_currency_check" CHECK ("website_pages"."structured_data_application_currency" in ('EUR', 'GBP', 'USD'));