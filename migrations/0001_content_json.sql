ALTER TABLE "website_pages" ALTER COLUMN "content" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "website_pages" ALTER COLUMN "content" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ALTER COLUMN "content" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "website_pages_versions" ALTER COLUMN "content" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "website_parts" ALTER COLUMN "content" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "website_parts" ALTER COLUMN "content" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "website_parts_versions" ALTER COLUMN "content" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "website_parts_versions" ALTER COLUMN "content" DROP NOT NULL;