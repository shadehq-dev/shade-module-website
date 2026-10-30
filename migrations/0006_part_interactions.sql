CREATE TABLE "website_part_interactions" (
	"part" uuid PRIMARY KEY NOT NULL,
	"interactions" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_published_part_interactions" (
	"part" uuid PRIMARY KEY NOT NULL,
	"page" jsonb NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "website_part_interactions" ADD CONSTRAINT "website_part_interactions_part_website_parts_id_fk" FOREIGN KEY ("part") REFERENCES "public"."website_parts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_part_interactions" ADD CONSTRAINT "website_part_interactions_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_published_part_interactions" ADD CONSTRAINT "website_published_part_interactions_part_website_parts_id_fk" FOREIGN KEY ("part") REFERENCES "public"."website_parts"("id") ON DELETE cascade ON UPDATE no action;