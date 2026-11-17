-- Indexes for published reads (SHADE's read and publish speed RP1, 17 November 2026), from `pnpm collections`: each
-- versions table gets the indexed and unique fields as plain indexes, its translations (locale, column) for them, and
-- each main table a unique index on published_version_id where it is set.
CREATE UNIQUE INDEX "website_footer_published_version_unique" ON "website_footer" USING btree ("published_version_id") WHERE "website_footer"."published_version_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "website_navigation_published_version_unique" ON "website_navigation" USING btree ("published_version_id") WHERE "website_navigation"."published_version_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "website_pages_published_version_unique" ON "website_pages" USING btree ("published_version_id") WHERE "website_pages"."published_version_id" is not null;--> statement-breakpoint
CREATE INDEX "website_pages_versions_title_idx" ON "website_pages_versions" USING btree ("title");--> statement-breakpoint
CREATE INDEX "website_pages_versions_slug_idx" ON "website_pages_versions" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "website_pages_versions_template_for_idx" ON "website_pages_versions" USING btree ("template_for");--> statement-breakpoint
CREATE INDEX "website_pages_versions_locales_locale_title_idx" ON "website_pages_versions_locales" USING btree ("locale","title");--> statement-breakpoint
CREATE INDEX "website_pages_versions_locales_locale_slug_idx" ON "website_pages_versions_locales" USING btree ("locale","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "website_parts_published_version_unique" ON "website_parts" USING btree ("published_version_id") WHERE "website_parts"."published_version_id" is not null;--> statement-breakpoint
CREATE INDEX "website_parts_versions_kind_when_default_idx" ON "website_parts_versions" USING btree ("kind") WHERE "website_parts_versions"."default" = true;--> statement-breakpoint
CREATE UNIQUE INDEX "website_posts_published_version_unique" ON "website_posts" USING btree ("published_version_id") WHERE "website_posts"."published_version_id" is not null;--> statement-breakpoint
CREATE INDEX "website_posts_versions_title_idx" ON "website_posts_versions" USING btree ("title");--> statement-breakpoint
CREATE INDEX "website_posts_versions_slug_idx" ON "website_posts_versions" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "website_posts_versions_date_idx" ON "website_posts_versions" USING btree ("date");--> statement-breakpoint
CREATE INDEX "website_posts_versions_locales_locale_title_idx" ON "website_posts_versions_locales" USING btree ("locale","title");--> statement-breakpoint
CREATE INDEX "website_posts_versions_locales_locale_slug_idx" ON "website_posts_versions_locales" USING btree ("locale","slug");