CREATE TABLE "website_component_interactions" (
	"component" text PRIMARY KEY NOT NULL,
	"interactions" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_page_interactions" (
	"page_id" uuid PRIMARY KEY NOT NULL,
	"interactions" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_published_interactions" (
	"page_id" uuid PRIMARY KEY NOT NULL,
	"page" jsonb NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "website_component_interactions" ADD CONSTRAINT "website_component_interactions_component_website_components_name_fk" FOREIGN KEY ("component") REFERENCES "public"."website_components"("name") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "website_component_interactions" ADD CONSTRAINT "website_component_interactions_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_page_interactions" ADD CONSTRAINT "website_page_interactions_page_id_website_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."website_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_page_interactions" ADD CONSTRAINT "website_page_interactions_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_published_interactions" ADD CONSTRAINT "website_published_interactions_page_id_website_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."website_pages"("id") ON DELETE cascade ON UPDATE no action;