import type { NodeTree } from '@shadestack/plugin-sdk/shared'
import { Id, ImageValue, Slug, Timestamp } from '@shadestack/plugin-sdk/shared'
import * as z from 'zod'

/*
 * The shapes of a page as the plugin's own tools see it (its MCP tools, decision 0059). Pages are entries of the
 * `website-pages` collection; these are typed views of them.
 */

/**
 * `draft`: never published, or unpublished. `published`: live on the site.
 * Whether a published page has newer unpublished edits is `hasUnpublishedChanges`, not a status.
 */
export const PageStatus = z.enum(['draft', 'published'])
export type PageStatus = z.infer<typeof PageStatus>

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
 * An item template (decision 0013): the page is built once per published item of `collection`, at
 * `/<path>/<item slug>`, with its blocks showing that item's fields. The page itself is not on the site.
 */
export const PageTemplate = z.object({
  /** A collection with item pages, e.g. `website-posts`. */
  collection: z.string().regex(/^[a-z][a-z0-9-]*$/).max(64),
  /** Where the items live: `nieuws` → `/nieuws/<slug>`. */
  path: Slug.min(1, 'Required')
})
export type PageTemplate = z.infer<typeof PageTemplate>

export const Page = z.object({
  id: Id,
  slug: Slug,
  title: z.string(),
  status: PageStatus,
  seo: PageSeo,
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

/** A page's latest version, with its content as stored: a node tree of blocks (decision 0058). */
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
 * Content as an editor, the API or the AI sends it: a node tree, or an old block tree (a list), which the collection
 * service converts (decision 0058). Shape only; the collection service runs `validateBlocksValue`.
 */
export const PageContentInput = z.union([
  z.array(z.unknown()).max(500),
  z.looseObject({ version: z.number().int(), nodes: z.array(z.unknown()) })
]) as unknown as z.ZodType<NodeTree | unknown[]>

export const CreatePageInput = z.object({
  title: z.string().trim().min(1).max(200),
  slug: Slug,
  seo: PageSeo.partial().optional(),
  /** Initial content: a node tree (or an old block tree). Validated with `validateBlocksValue`. */
  content: PageContentInput.default({ version: 2, nodes: [] } as NodeTree)
})
export type CreatePageInput = z.infer<typeof CreatePageInput>

export const PageListQuery = z.object({
  search: z.string().trim().max(200).optional(),
  status: PageStatus.optional(),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(25)
})
export type PageListQuery = z.infer<typeof PageListQuery>
