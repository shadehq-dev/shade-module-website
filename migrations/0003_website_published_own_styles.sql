CREATE TABLE "website_published_local_styles" (
	"tree_id" uuid NOT NULL,
	"node_id" text NOT NULL,
	"style" jsonb NOT NULL,
	CONSTRAINT "website_published_local_styles_tree_id_node_id_pk" PRIMARY KEY("tree_id","node_id")
);
--> statement-breakpoint
CREATE TABLE "website_published_part_styles" (
	"part" uuid NOT NULL,
	"node_id" text NOT NULL,
	"style" jsonb NOT NULL,
	CONSTRAINT "website_published_part_styles_part_node_id_pk" PRIMARY KEY("part","node_id")
);
--> statement-breakpoint
ALTER TABLE "website_pages" ADD COLUMN "design" jsonb;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ADD COLUMN "design" jsonb;--> statement-breakpoint
ALTER TABLE "website_parts" ADD COLUMN "design" jsonb;--> statement-breakpoint
ALTER TABLE "website_parts_versions" ADD COLUMN "design" jsonb;--> statement-breakpoint
ALTER TABLE "website_published_local_styles" ADD CONSTRAINT "website_published_local_styles_tree_id_website_pages_id_fk" FOREIGN KEY ("tree_id") REFERENCES "public"."website_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_published_part_styles" ADD CONSTRAINT "website_published_part_styles_part_website_parts_id_fk" FOREIGN KEY ("part") REFERENCES "public"."website_parts"("id") ON DELETE cascade ON UPDATE no action;