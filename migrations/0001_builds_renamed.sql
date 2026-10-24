-- The site's deploys are its builds (SHADE's naming pull request 9, its decision 0004 point 18; Dimitri, 24 October
-- 2026): `website_deploys` becomes `website_builds`, with its keys and index. Rows and columns stay. One migration
-- without a release keeping both: nothing is live yet.
ALTER TABLE "website_deploys" RENAME TO "website_builds";--> statement-breakpoint
ALTER TABLE "website_builds" RENAME CONSTRAINT "website_deploys_pkey" TO "website_builds_pkey";--> statement-breakpoint
ALTER TABLE "website_builds" RENAME CONSTRAINT "website_deploys_requested_by_id_team_members_id_fk" TO "website_builds_requested_by_id_team_members_id_fk";--> statement-breakpoint
ALTER INDEX "website_deploys_created_at_idx" RENAME TO "website_builds_created_at_idx";
