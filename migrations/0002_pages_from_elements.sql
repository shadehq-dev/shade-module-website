ALTER TABLE "website_pages_locales" DROP COLUMN "content";--> statement-breakpoint
ALTER TABLE "website_pages_versions_locales" DROP COLUMN "content";--> statement-breakpoint
ALTER TABLE "website_theme" DROP COLUMN "custom_css";--> statement-breakpoint
-- Pages are built from elements (editor plan C3): the blocks they held go, in every version, so no version holds a
-- tree the tree field refuses. Their titles, slugs and SEO stay. No site was live with blocks.
UPDATE "website_pages" SET "content" = '{"version":2,"nodes":[]}'::jsonb;--> statement-breakpoint
UPDATE "website_pages_versions" SET "content" = '{"version":2,"nodes":[]}'::jsonb;
