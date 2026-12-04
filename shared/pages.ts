import type { NodeTree } from '@shadestack/tree'
import { Id, ImageValue, Slug, Timestamp } from '@shadestack/module-sdk/shared'
import * as z from 'zod'
import { PageStructuredData } from './structured-data.ts'

/*
 * The shapes of a page as the module's own tools see it (its MCP tools, decision website:0001). Pages are entries of the
 * `website-pages` collection; these are typed views of them.
 */

/**
 * `draft`: never published, or unpublished. `published`: live on the site.
 * Whether a published page has newer unpublished edits is `hasUnpublishedChanges`, not a status.
 */
export const PageStatus = z.enum(['draft', 'published'])

export const PageSeo = z.object({
  /** Overrides the page title in `<title>`; the site settings' title template still applies. */
  title: z.string().max(120).optional(),
  description: z.string().max(320).optional(),
  image: ImageValue.nullable().default(null),
  noindex: z.boolean().default(false),
  /** Absolute canonical URL when it differs from the page's own URL. */
  canonical: z.url().optional()
})
export type PageSeo = z.infer<typeof PageSeo>

/**
 * An item template (decision website:0001): the page is built once per published item of `collection`, at
 * `/<path>/<item slug>`, showing that item's fields once its tree can read them (editor plan C4). The page itself is
 * not on the site.
 */
export const PageTemplate = z.object({
  /** A collection with item pages, e.g. `website-posts`. */
  collection: z.string().regex(/^[a-z][a-z0-9-]*$/).max(64),
  /** Where the items live: `nieuws` → `/nieuws/<slug>`. */
  path: Slug.min(1, 'Required')
})

export const Page = z.object({
  id: Id,
  slug: Slug,
  title: z.string(),
  status: PageStatus,
  seo: PageSeo,
  /** The presets of the page's structured data (JSON-LD); what is left out is off. */
  structuredData: PageStructuredData,
  template: PageTemplate.nullable(),
  publishedVersionId: Id.nullable(),
  latestVersionId: Id.nullable(),
  publishedAt: Timestamp.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp
})
export type Page = z.infer<typeof Page>

/** A page in a list, with whether its working copy differs from what is live. */
export const PageSummary = Page.extend({ hasUnpublishedChanges: z.boolean() })
export type PageSummary = z.infer<typeof PageSummary>

/** A page's latest version, with its content as stored: a node tree of elements and text (decision 0015). */
export interface PageDraft {
  id: string
  content: NodeTree
  data: Record<string, unknown>
  createdAt: string
}

export interface PageWithDraft extends Page {
  draft: PageDraft | null
  hasUnpublishedChanges: boolean
}

/**
 * Content as an editor, the API or the AI sends it: a node tree of elements and text (decision 0015). Shape only; the
 * collection service runs `validateTree` with the site's languages.
 */
export const PageContentInput = z.looseObject({ version: z.number().int(), nodes: z.array(z.unknown()) })

export const CreatePageInput = z.object({
  title: z.string().trim().min(1).max(200),
  slug: Slug,
  seo: PageSeo.partial().optional(),
  /** Initial content: a node tree. Validated with `validateTree`. */
  content: PageContentInput.default({ version: 2, nodes: [] })
})

export const PageListQuery = z.object({
  search: z.string().trim().max(200).optional(),
  status: PageStatus.optional(),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(25)
})

/**
 * A page's SEO fields as the AI sets them (`website_set_seo`), the collection's limits: a field left out keeps its
 * value, null clears it. The social image is the media library's, chosen in the admin.
 */
export const PageSeoInput = z.strictObject({
  title: z.string().trim().min(1).max(120).nullable().optional(),
  description: z.string().trim().min(1).max(320).nullable().optional(),
  noindex: z.boolean().optional(),
  canonical: z.string().trim().min(1).max(2048).nullable().optional()
})

/**
 * Copying a page: a new draft with the page's content, SEO, styles and every language's texts. The new title and
 * slug are the default language's; without them the title gets " (copy)" and the slug `-copy` on its last part. Another
 * language's title and slug may be given too (`translations`, by language code), else they follow the same rule.
 */
export const DuplicatePageInput = z.strictObject({
  title: z.string().trim().min(1).max(200).optional(),
  slug: Slug.optional(),
  translations: z.record(z.string().max(10), z.strictObject({ title: z.string().trim().min(1).max(200).optional(), slug: Slug.optional() })).optional()
})
