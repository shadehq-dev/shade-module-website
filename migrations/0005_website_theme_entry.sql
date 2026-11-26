CREATE TABLE "website_theme_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" integer NOT NULL,
	"tokens" jsonb
);
--> statement-breakpoint
ALTER TABLE "website_theme" ALTER COLUMN "tokens" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "website_theme" ADD COLUMN "status" "entry_status" DEFAULT 'draft' NOT NULL;--> statement-breakpoint
ALTER TABLE "website_theme" ADD COLUMN "latest_version_id" uuid;--> statement-breakpoint
ALTER TABLE "website_theme" ADD COLUMN "published_version_id" uuid;--> statement-breakpoint
ALTER TABLE "website_theme" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "website_theme" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "website_theme" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "website_theme_versions" ADD CONSTRAINT "website_theme_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_theme_versions" ADD CONSTRAINT "website_theme_versions_parent_id_website_theme_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_theme"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "website_theme_versions_parent_idx" ON "website_theme_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
ALTER TABLE "website_theme" ADD CONSTRAINT "website_theme_latest_version_id_website_theme_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."website_theme_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_theme" ADD CONSTRAINT "website_theme_published_version_id_website_theme_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."website_theme_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_theme" ADD CONSTRAINT "website_theme_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "website_theme_published_version_unique" ON "website_theme" USING btree ("published_version_id") WHERE "website_theme"."published_version_id" is not null;--> statement-breakpoint
ALTER TABLE "website_theme" ADD CONSTRAINT "website_theme_published_version" CHECK ("website_theme"."status" <> 'published' or "website_theme"."published_version_id" is not null);