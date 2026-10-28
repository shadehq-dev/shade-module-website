CREATE TABLE "website_component_styles" (
	"component" text NOT NULL,
	"node_id" text NOT NULL,
	"style" jsonb NOT NULL,
	CONSTRAINT "website_component_styles_component_node_id_pk" PRIMARY KEY("component","node_id")
);
--> statement-breakpoint
ALTER TABLE "website_components" ADD COLUMN "label" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "website_components" ADD COLUMN "variants" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "website_components" ADD COLUMN "default_variant" text;--> statement-breakpoint
ALTER TABLE "website_components" ADD COLUMN "labels" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "website_components" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "website_component_styles" ADD CONSTRAINT "website_component_styles_component_website_components_name_fk" FOREIGN KEY ("component") REFERENCES "public"."website_components"("name") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "website_components" ADD CONSTRAINT "website_components_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;