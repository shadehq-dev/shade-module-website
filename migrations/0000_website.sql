-- The website plugin's tables (decision 0013): its collections' (pages, navigation, footer, posts, parts, with their
-- versions and translations; `pnpm collections`), the theme, the site's styles, the component library, interactions,
-- redirects, the build log and the pages' accessibility reports. Generated from the tables in code when the plugin's
-- migrations were squashed into one baseline (SHADE's batch K0, 17 November 2026; until 0.1.0 there are no live
-- instances, and the history is squashed again just before it). A database migrated by the earlier history is refused.
CREATE TABLE "website_footer" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"copyright" text,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "website_footer_singleton" CHECK ("website_footer"."id" = 1),
	CONSTRAINT "website_footer_published_version" CHECK ("website_footer"."status" <> 'published' or "website_footer"."published_version_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "website_footer_columns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" integer NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "website_footer_columns_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"link_kind" text,
	"link_collection" text,
	"link_entry_id" uuid,
	"link_url" text,
	"link_anchor" text,
	"link_new_tab" boolean DEFAULT false NOT NULL,
	CONSTRAINT "website_footer_columns_links_link_kind_check" CHECK ("website_footer_columns_links"."link_kind" in ('entry', 'url'))
);
--> statement-breakpoint
CREATE TABLE "website_footer_columns_links_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "website_footer_columns_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "website_footer_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" integer NOT NULL,
	"copyright" text
);
--> statement-breakpoint
CREATE TABLE "website_footer_social" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" integer NOT NULL,
	"platform" text,
	"url" text,
	CONSTRAINT "website_footer_social_platform_check" CHECK ("website_footer_social"."platform" in ('facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok', 'github', 'mastodon'))
);
--> statement-breakpoint
CREATE TABLE "website_footer_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" integer NOT NULL,
	"copyright" text
);
--> statement-breakpoint
CREATE TABLE "website_footer_versions_columns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "website_footer_versions_columns_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"link_kind" text,
	"link_collection" text,
	"link_entry_id" uuid,
	"link_url" text,
	"link_anchor" text,
	"link_new_tab" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_footer_versions_columns_links_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "website_footer_versions_columns_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "website_footer_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"copyright" text
);
--> statement-breakpoint
CREATE TABLE "website_footer_versions_social" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"platform" text,
	"url" text
);
--> statement-breakpoint
CREATE TABLE "website_navigation" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"cta_label" text,
	"cta_link_kind" text,
	"cta_link_collection" text,
	"cta_link_entry_id" uuid,
	"cta_link_url" text,
	"cta_link_anchor" text,
	"cta_link_new_tab" boolean DEFAULT false NOT NULL,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "website_navigation_singleton" CHECK ("website_navigation"."id" = 1),
	CONSTRAINT "website_navigation_published_version" CHECK ("website_navigation"."status" <> 'published' or "website_navigation"."published_version_id" is not null),
	CONSTRAINT "website_navigation_cta_link_kind_check" CHECK ("website_navigation"."cta_link_kind" in ('entry', 'url'))
);
--> statement-breakpoint
CREATE TABLE "website_navigation_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" integer NOT NULL,
	"label" text,
	"link_kind" text,
	"link_collection" text,
	"link_entry_id" uuid,
	"link_url" text,
	"link_anchor" text,
	"link_new_tab" boolean DEFAULT false NOT NULL,
	CONSTRAINT "website_navigation_items_link_kind_check" CHECK ("website_navigation_items"."link_kind" in ('entry', 'url'))
);
--> statement-breakpoint
CREATE TABLE "website_navigation_items_children" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"link_kind" text,
	"link_collection" text,
	"link_entry_id" uuid,
	"link_url" text,
	"link_anchor" text,
	"link_new_tab" boolean DEFAULT false NOT NULL,
	CONSTRAINT "website_navigation_items_children_link_kind_check" CHECK ("website_navigation_items_children"."link_kind" in ('entry', 'url'))
);
--> statement-breakpoint
CREATE TABLE "website_navigation_items_children_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "website_navigation_items_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "website_navigation_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" integer NOT NULL,
	"cta_label" text
);
--> statement-breakpoint
CREATE TABLE "website_navigation_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" integer NOT NULL,
	"cta_label" text,
	"cta_link_kind" text,
	"cta_link_collection" text,
	"cta_link_entry_id" uuid,
	"cta_link_url" text,
	"cta_link_anchor" text,
	"cta_link_new_tab" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_navigation_versions_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"link_kind" text,
	"link_collection" text,
	"link_entry_id" uuid,
	"link_url" text,
	"link_anchor" text,
	"link_new_tab" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_navigation_versions_items_children" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"link_kind" text,
	"link_collection" text,
	"link_entry_id" uuid,
	"link_url" text,
	"link_anchor" text,
	"link_new_tab" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_navigation_versions_items_children_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "website_navigation_versions_items_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "website_navigation_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"cta_label" text
);
--> statement-breakpoint
CREATE TABLE "website_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"slug" text,
	"seo_title" text,
	"seo_description" text,
	"seo_image_id" uuid,
	"seo_noindex" boolean DEFAULT false NOT NULL,
	"seo_canonical" text,
	"content" jsonb,
	"layout_header_id" uuid,
	"layout_no_header" boolean DEFAULT false NOT NULL,
	"layout_footer_id" uuid,
	"layout_no_footer" boolean DEFAULT false NOT NULL,
	"template_for" text,
	"item_path" text,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "website_pages_slug_unique" UNIQUE("slug"),
	CONSTRAINT "website_pages_published_version" CHECK ("website_pages"."status" <> 'published' or "website_pages"."published_version_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "website_pages_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"seo_title" text,
	"seo_description" text,
	"item_path" text
);
--> statement-breakpoint
CREATE TABLE "website_pages_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"seo_title" text,
	"seo_description" text,
	"seo_image_id" uuid,
	"seo_noindex" boolean DEFAULT false NOT NULL,
	"seo_canonical" text,
	"content" jsonb,
	"layout_header_id" uuid,
	"layout_no_header" boolean DEFAULT false NOT NULL,
	"layout_footer_id" uuid,
	"layout_no_footer" boolean DEFAULT false NOT NULL,
	"template_for" text,
	"item_path" text
);
--> statement-breakpoint
CREATE TABLE "website_pages_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"seo_title" text,
	"seo_description" text,
	"item_path" text
);
--> statement-breakpoint
CREATE TABLE "website_parts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"kind" text,
	"default" boolean DEFAULT false NOT NULL,
	"content" jsonb,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "website_parts_published_version" CHECK ("website_parts"."status" <> 'published' or "website_parts"."published_version_id" is not null),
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
	"content" jsonb
);
--> statement-breakpoint
CREATE TABLE "website_parts_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "website_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"slug" text,
	"date" date,
	"excerpt" text,
	"image_id" uuid,
	"body" jsonb,
	"seo_title" text,
	"seo_description" text,
	"seo_noindex" boolean DEFAULT false NOT NULL,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "website_posts_slug_unique" UNIQUE("slug"),
	CONSTRAINT "website_posts_published_version" CHECK ("website_posts"."status" <> 'published' or "website_posts"."published_version_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "website_posts_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"excerpt" text,
	"body" jsonb,
	"seo_title" text,
	"seo_description" text
);
--> statement-breakpoint
CREATE TABLE "website_posts_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"date" date,
	"excerpt" text,
	"image_id" uuid,
	"body" jsonb,
	"seo_title" text,
	"seo_description" text,
	"seo_noindex" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_posts_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"excerpt" text,
	"body" jsonb,
	"seo_title" text,
	"seo_description" text
);
--> statement-breakpoint
CREATE TABLE "website_accessibility" (
	"page_id" uuid PRIMARY KEY NOT NULL,
	"warnings" jsonb NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_builds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reasons" jsonb NOT NULL,
	"response_status" integer,
	"error" text,
	"requested_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"build_status" text,
	"build_error" text,
	"built_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "website_component_interactions" (
	"component" text PRIMARY KEY NOT NULL,
	"interactions" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_component_styles" (
	"component" text NOT NULL,
	"node_id" text NOT NULL,
	"style" jsonb NOT NULL,
	CONSTRAINT "website_component_styles_component_node_id_pk" PRIMARY KEY("component","node_id")
);
--> statement-breakpoint
CREATE TABLE "website_components" (
	"name" text PRIMARY KEY NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"tree" jsonb NOT NULL,
	"interface" jsonb NOT NULL,
	"defaults" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"variants" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"default_variant" text,
	"labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_local_styles" (
	"tree_id" uuid NOT NULL,
	"node_id" text NOT NULL,
	"style" jsonb NOT NULL,
	CONSTRAINT "website_local_styles_tree_id_node_id_pk" PRIMARY KEY("tree_id","node_id")
);
--> statement-breakpoint
CREATE TABLE "website_page_interactions" (
	"page_id" uuid PRIMARY KEY NOT NULL,
	"interactions" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_part_interactions" (
	"part" uuid PRIMARY KEY NOT NULL,
	"interactions" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_part_styles" (
	"part" uuid NOT NULL,
	"node_id" text NOT NULL,
	"style" jsonb NOT NULL,
	CONSTRAINT "website_part_styles_part_node_id_pk" PRIMARY KEY("part","node_id")
);
--> statement-breakpoint
CREATE TABLE "website_published_interactions" (
	"page_id" uuid PRIMARY KEY NOT NULL,
	"page" jsonb NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_published_part_interactions" (
	"part" uuid PRIMARY KEY NOT NULL,
	"page" jsonb NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website_redirects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"from_path" text NOT NULL,
	"to_path" text NOT NULL,
	"status" integer DEFAULT 301 NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"note" text,
	"repointed_from" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "website_redirects_from_path_unique" UNIQUE("from_path")
);
--> statement-breakpoint
CREATE TABLE "website_styles" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"sheet" jsonb NOT NULL,
	"compiled_css" text DEFAULT '' NOT NULL,
	"compiled_at" timestamp with time zone,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "website_styles_singleton" CHECK ("website_styles"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "website_theme" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"tokens" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "website_theme_singleton" CHECK ("website_theme"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "website_footer" ADD CONSTRAINT "website_footer_latest_version_id_website_footer_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."website_footer_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer" ADD CONSTRAINT "website_footer_published_version_id_website_footer_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."website_footer_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer" ADD CONSTRAINT "website_footer_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer" ADD CONSTRAINT "website_footer_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer_columns" ADD CONSTRAINT "website_footer_columns_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_footer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer_columns_links" ADD CONSTRAINT "website_footer_columns_links_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_footer_columns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer_columns_links_locales" ADD CONSTRAINT "website_footer_columns_links_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_footer_columns_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer_columns_locales" ADD CONSTRAINT "website_footer_columns_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_footer_columns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer_locales" ADD CONSTRAINT "website_footer_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_footer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer_social" ADD CONSTRAINT "website_footer_social_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_footer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer_versions" ADD CONSTRAINT "website_footer_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer_versions" ADD CONSTRAINT "website_footer_versions_parent_id_website_footer_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_footer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer_versions_columns" ADD CONSTRAINT "website_footer_versions_columns_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_footer_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer_versions_columns_links" ADD CONSTRAINT "website_footer_versions_columns_links_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_footer_versions_columns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer_versions_columns_links_locales" ADD CONSTRAINT "website_footer_versions_columns_links_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_footer_versions_columns_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer_versions_columns_locales" ADD CONSTRAINT "website_footer_versions_columns_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_footer_versions_columns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer_versions_locales" ADD CONSTRAINT "website_footer_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_footer_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_footer_versions_social" ADD CONSTRAINT "website_footer_versions_social_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_footer_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation" ADD CONSTRAINT "website_navigation_latest_version_id_website_navigation_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."website_navigation_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation" ADD CONSTRAINT "website_navigation_published_version_id_website_navigation_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."website_navigation_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation" ADD CONSTRAINT "website_navigation_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation" ADD CONSTRAINT "website_navigation_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation_items" ADD CONSTRAINT "website_navigation_items_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_navigation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation_items_children" ADD CONSTRAINT "website_navigation_items_children_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_navigation_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation_items_children_locales" ADD CONSTRAINT "website_navigation_items_children_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_navigation_items_children"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation_items_locales" ADD CONSTRAINT "website_navigation_items_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_navigation_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation_locales" ADD CONSTRAINT "website_navigation_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_navigation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation_versions" ADD CONSTRAINT "website_navigation_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation_versions" ADD CONSTRAINT "website_navigation_versions_parent_id_website_navigation_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_navigation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation_versions_items" ADD CONSTRAINT "website_navigation_versions_items_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_navigation_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation_versions_items_children" ADD CONSTRAINT "website_navigation_versions_items_children_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_navigation_versions_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation_versions_items_children_locales" ADD CONSTRAINT "website_navigation_versions_items_children_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_navigation_versions_items_children"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation_versions_items_locales" ADD CONSTRAINT "website_navigation_versions_items_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_navigation_versions_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_navigation_versions_locales" ADD CONSTRAINT "website_navigation_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_navigation_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_seo_image_id_media_id_fk" FOREIGN KEY ("seo_image_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_layout_header_id_website_parts_id_fk" FOREIGN KEY ("layout_header_id") REFERENCES "public"."website_parts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_layout_footer_id_website_parts_id_fk" FOREIGN KEY ("layout_footer_id") REFERENCES "public"."website_parts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_latest_version_id_website_pages_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."website_pages_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_published_version_id_website_pages_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."website_pages_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages_locales" ADD CONSTRAINT "website_pages_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD CONSTRAINT "website_pages_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD CONSTRAINT "website_pages_versions_parent_id_website_pages_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD CONSTRAINT "website_pages_versions_seo_image_id_media_id_fk" FOREIGN KEY ("seo_image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD CONSTRAINT "website_pages_versions_layout_header_id_website_parts_id_fk" FOREIGN KEY ("layout_header_id") REFERENCES "public"."website_parts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD CONSTRAINT "website_pages_versions_layout_footer_id_website_parts_id_fk" FOREIGN KEY ("layout_footer_id") REFERENCES "public"."website_parts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages_versions_locales" ADD CONSTRAINT "website_pages_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_pages_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts" ADD CONSTRAINT "website_parts_latest_version_id_website_parts_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."website_parts_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts" ADD CONSTRAINT "website_parts_published_version_id_website_parts_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."website_parts_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts" ADD CONSTRAINT "website_parts_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts" ADD CONSTRAINT "website_parts_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts_locales" ADD CONSTRAINT "website_parts_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_parts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts_versions" ADD CONSTRAINT "website_parts_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts_versions" ADD CONSTRAINT "website_parts_versions_parent_id_website_parts_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_parts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_parts_versions_locales" ADD CONSTRAINT "website_parts_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_parts_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_posts" ADD CONSTRAINT "website_posts_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_posts" ADD CONSTRAINT "website_posts_latest_version_id_website_posts_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."website_posts_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_posts" ADD CONSTRAINT "website_posts_published_version_id_website_posts_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."website_posts_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_posts" ADD CONSTRAINT "website_posts_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_posts" ADD CONSTRAINT "website_posts_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_posts_locales" ADD CONSTRAINT "website_posts_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_posts_versions" ADD CONSTRAINT "website_posts_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_posts_versions" ADD CONSTRAINT "website_posts_versions_parent_id_website_posts_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_posts_versions" ADD CONSTRAINT "website_posts_versions_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_posts_versions_locales" ADD CONSTRAINT "website_posts_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."website_posts_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_accessibility" ADD CONSTRAINT "website_accessibility_page_id_website_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."website_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_builds" ADD CONSTRAINT "website_builds_requested_by_id_team_members_id_fk" FOREIGN KEY ("requested_by_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_component_interactions" ADD CONSTRAINT "website_component_interactions_component_website_components_name_fk" FOREIGN KEY ("component") REFERENCES "public"."website_components"("name") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "website_component_interactions" ADD CONSTRAINT "website_component_interactions_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_component_styles" ADD CONSTRAINT "website_component_styles_component_website_components_name_fk" FOREIGN KEY ("component") REFERENCES "public"."website_components"("name") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "website_components" ADD CONSTRAINT "website_components_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_local_styles" ADD CONSTRAINT "website_local_styles_tree_id_website_pages_id_fk" FOREIGN KEY ("tree_id") REFERENCES "public"."website_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_page_interactions" ADD CONSTRAINT "website_page_interactions_page_id_website_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."website_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_page_interactions" ADD CONSTRAINT "website_page_interactions_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_part_interactions" ADD CONSTRAINT "website_part_interactions_part_website_parts_id_fk" FOREIGN KEY ("part") REFERENCES "public"."website_parts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_part_interactions" ADD CONSTRAINT "website_part_interactions_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_part_styles" ADD CONSTRAINT "website_part_styles_part_website_parts_id_fk" FOREIGN KEY ("part") REFERENCES "public"."website_parts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_published_interactions" ADD CONSTRAINT "website_published_interactions_page_id_website_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."website_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_published_part_interactions" ADD CONSTRAINT "website_published_part_interactions_part_website_parts_id_fk" FOREIGN KEY ("part") REFERENCES "public"."website_parts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_redirects" ADD CONSTRAINT "website_redirects_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_styles" ADD CONSTRAINT "website_styles_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_theme" ADD CONSTRAINT "website_theme_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "website_footer_columns_parent_idx" ON "website_footer_columns" USING btree ("parent_id","position");--> statement-breakpoint
CREATE INDEX "website_footer_columns_links_parent_idx" ON "website_footer_columns_links" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "website_footer_columns_links_locales_parent_locale_unique" ON "website_footer_columns_links_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "website_footer_columns_locales_parent_locale_unique" ON "website_footer_columns_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "website_footer_locales_parent_locale_unique" ON "website_footer_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "website_footer_social_parent_idx" ON "website_footer_social" USING btree ("parent_id","position");--> statement-breakpoint
CREATE INDEX "website_footer_versions_parent_idx" ON "website_footer_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE INDEX "website_footer_versions_columns_parent_idx" ON "website_footer_versions_columns" USING btree ("parent_id","position");--> statement-breakpoint
CREATE INDEX "website_footer_versions_columns_links_parent_idx" ON "website_footer_versions_columns_links" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "website_footer_versions_columns_links_locales_parent_l_3524a2a8" ON "website_footer_versions_columns_links_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "website_footer_versions_columns_locales_parent_locale_unique" ON "website_footer_versions_columns_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "website_footer_versions_locales_parent_locale_unique" ON "website_footer_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "website_footer_versions_social_parent_idx" ON "website_footer_versions_social" USING btree ("parent_id","position");--> statement-breakpoint
CREATE INDEX "website_navigation_items_parent_idx" ON "website_navigation_items" USING btree ("parent_id","position");--> statement-breakpoint
CREATE INDEX "website_navigation_items_children_parent_idx" ON "website_navigation_items_children" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "website_navigation_items_children_locales_parent_locale_unique" ON "website_navigation_items_children_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "website_navigation_items_locales_parent_locale_unique" ON "website_navigation_items_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "website_navigation_locales_parent_locale_unique" ON "website_navigation_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "website_navigation_versions_parent_idx" ON "website_navigation_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE INDEX "website_navigation_versions_items_parent_idx" ON "website_navigation_versions_items" USING btree ("parent_id","position");--> statement-breakpoint
CREATE INDEX "website_navigation_versions_items_children_parent_idx" ON "website_navigation_versions_items_children" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "website_navigation_versions_items_children_locales_par_66c88834" ON "website_navigation_versions_items_children_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "website_navigation_versions_items_locales_parent_locale_unique" ON "website_navigation_versions_items_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "website_navigation_versions_locales_parent_locale_unique" ON "website_navigation_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "website_pages_title_idx" ON "website_pages" USING btree ("title");--> statement-breakpoint
CREATE UNIQUE INDEX "website_pages_template_for_unique" ON "website_pages" USING btree ("template_for");--> statement-breakpoint
CREATE INDEX "website_pages_status_idx" ON "website_pages" USING btree ("status");--> statement-breakpoint
CREATE INDEX "website_pages_updated_at_idx" ON "website_pages" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "website_pages_locales_parent_locale_unique" ON "website_pages_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "website_pages_locales_locale_slug_unique" ON "website_pages_locales" USING btree ("locale","slug");--> statement-breakpoint
CREATE INDEX "website_pages_versions_parent_idx" ON "website_pages_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "website_pages_versions_locales_parent_locale_unique" ON "website_pages_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "website_parts_kind_when_default_unique" ON "website_parts" USING btree ("kind") WHERE "website_parts"."default" = true;--> statement-breakpoint
CREATE INDEX "website_parts_status_idx" ON "website_parts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "website_parts_updated_at_idx" ON "website_parts" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "website_parts_locales_parent_locale_unique" ON "website_parts_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "website_parts_versions_parent_idx" ON "website_parts_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "website_parts_versions_locales_parent_locale_unique" ON "website_parts_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "website_posts_title_idx" ON "website_posts" USING btree ("title");--> statement-breakpoint
CREATE INDEX "website_posts_date_idx" ON "website_posts" USING btree ("date");--> statement-breakpoint
CREATE INDEX "website_posts_status_idx" ON "website_posts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "website_posts_updated_at_idx" ON "website_posts" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "website_posts_locales_parent_locale_unique" ON "website_posts_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "website_posts_locales_locale_slug_unique" ON "website_posts_locales" USING btree ("locale","slug");--> statement-breakpoint
CREATE INDEX "website_posts_versions_parent_idx" ON "website_posts_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "website_posts_versions_locales_parent_locale_unique" ON "website_posts_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "website_builds_created_at_idx" ON "website_builds" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "website_builds_status_created_at_idx" ON "website_builds" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "website_redirects_to_path_idx" ON "website_redirects" USING btree ("to_path");