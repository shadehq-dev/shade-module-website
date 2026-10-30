CREATE TABLE "website_parts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"kind" text,
	"default" boolean DEFAULT false NOT NULL,
	"content" jsonb DEFAULT '{"version":2,"nodes":[]}'::jsonb NOT NULL,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "website_parts_kind_check" CHECK ("website_parts"."kind" in ('header', 'footer'))
);
--> statement-breakpoint
CREATE TABLE "website_parts_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "website_parts_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"kind" text,
	"default" boolean DEFAULT false NOT NULL,
	"content" jsonb DEFAULT '{"version":2,"nodes":[]}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_parts_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "website_part_styles" (
	"part" uuid NOT NULL,
	"node_id" text NOT NULL,
	"style" jsonb NOT NULL,
	CONSTRAINT "website_part_styles_part_node_id_pk" PRIMARY KEY("part","node_id")
);
--> statement-breakpoint
ALTER TABLE "website_pages" ADD COLUMN "layout_header_id" uuid;--> statement-breakpoint
ALTER TABLE "website_pages" ADD COLUMN "layout_no_header" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "website_pages" ADD COLUMN "layout_footer_id" uuid;--> statement-breakpoint
ALTER TABLE "website_pages" ADD COLUMN "layout_no_footer" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD COLUMN "layout_header_id" uuid;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD COLUMN "layout_no_header" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD COLUMN "layout_footer_id" uuid;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD COLUMN "layout_no_footer" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "website_parts" ADD CONSTRAINT "website_parts_latest_version_id_website_parts_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."website_parts_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts" ADD CONSTRAINT "website_parts_published_version_id_website_parts_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."website_parts_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts" ADD CONSTRAINT "website_parts_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts" ADD CONSTRAINT "website_parts_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts_locales" ADD CONSTRAINT "website_parts_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_parts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts_versions" ADD CONSTRAINT "website_parts_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts_versions" ADD CONSTRAINT "website_parts_versions_parent_id_website_parts_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_parts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts_versions_locales" ADD CONSTRAINT "website_parts_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_parts_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_part_styles" ADD CONSTRAINT "website_part_styles_part_website_parts_id_fk" FOREIGN KEY ("part") REFERENCES "public"."website_parts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "website_parts_status_idx" ON "website_parts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "website_parts_updated_at_idx" ON "website_parts" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "website_parts_locales_parent_locale_unique" ON "website_parts_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "website_parts_versions_parent_idx" ON "website_parts_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "website_parts_versions_locales_parent_locale_unique" ON "website_parts_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_layout_header_id_website_parts_id_fk" FOREIGN KEY ("layout_header_id") REFERENCES "public"."website_parts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_layout_footer_id_website_parts_id_fk" FOREIGN KEY ("layout_footer_id") REFERENCES "public"."website_parts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD CONSTRAINT "website_pages_versions_layout_header_id_website_parts_id_fk" FOREIGN KEY ("layout_header_id") REFERENCES "public"."website_parts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD CONSTRAINT "website_pages_versions_layout_footer_id_website_parts_id_fk" FOREIGN KEY ("layout_footer_id") REFERENCES "public"."website_parts"("id") ON DELETE set null ON UPDATE no action;