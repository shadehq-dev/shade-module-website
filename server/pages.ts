import { and, eq, sql } from 'drizzle-orm'
import {
  asNodeTree,
  assertCan,
  blockView,
  conflict,
  createEntry,
  getCollection,
  getEntry,
  getEntryVersion,
  listEntries,
  parseInput,
  readSiteSettings,
  saveEntry,
  toTranslation,
  validation,
  type DbOrTx,
  type Entry,
  type NodeTree,
  type Paginated,
  type PublishCheck,
  type SaveCheck,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import type * as z from 'zod'
import { PAGES } from '../shared/collections'
import { CreatePageInput, PageListQuery, type Page, type PageDraft, type PageSeo, type PageSummary, type PageWithDraft } from '../shared/pages'
import { websitePages, websitePagesVersions } from './collections.generated.sql'

/*
 * Pages are the `website-pages` collection (decision 0059), written through the collection service like any entries,
 * so every route keeps the page rules below (save and publish checks). These functions are typed views for the
 * plugin's MCP tools; pages are edited as entries until the website editor comes (editor plan C1).
 */

interface PageData {
  title: string | null
  slug: string | null
  seo: { title: string | null, description: string | null, image: { mediaId: string } | null, noindex: boolean, canonical: string | null } | null
  content: unknown
  templateFor: string | null
  itemPath: string | null
}

function toSeo(seo: PageData['seo']): PageSeo {
  return {
    ...(seo?.title ? { title: seo.title } : {}),
    ...(seo?.description ? { description: seo.description } : {}),
    image: seo?.image ?? null,
    noindex: seo?.noindex ?? false,
    ...(seo?.canonical ? { canonical: seo.canonical } : {})
  }
}

/** An entry of `website-pages` as a page. */
export function toPage(entry: Entry): Page {
  const data = entry.data as unknown as PageData
  return {
    id: entry.id,
    slug: data.slug ?? '',
    title: data.title ?? '',
    status: entry.meta.status,
    seo: toSeo(data.seo),
    template: data.templateFor ? { collection: data.templateFor, path: data.itemPath ?? '' } : null,
    publishedVersionId: entry.meta.publishedVersionId,
    latestVersionId: entry.meta.latestVersionId,
    publishedAt: entry.meta.publishedAt,
    createdAt: entry.meta.createdAt,
    updatedAt: entry.meta.updatedAt
  }
}

async function withDraft(ctx: ServiceContext, entry: Entry): Promise<PageWithDraft> {
  let draft: PageDraft | null = null
  if (entry.meta.latestVersionId) {
    const version = await getEntryVersion(ctx, PAGES, entry.id, entry.meta.latestVersionId)
    draft = { id: version.id, content: asNodeTree((version.data as unknown as PageData).content), data: version.data, createdAt: version.createdAt }
  }
  return { ...toPage(entry), draft, hasUnpublishedChanges: entry.meta.hasUnpublishedChanges }
}

/** Pages for a list: newest change first; `search` matches the title. Permission `collections.website-pages.read`. */
export async function listPages(ctx: ServiceContext, query: z.input<typeof PageListQuery>): Promise<Paginated<PageSummary>> {
  const parsed = parseInput(PageListQuery, query)
  const result = await listEntries(ctx, PAGES, {
    page: parsed.page,
    perPage: parsed.perPage,
    sort: '-updatedAt',
    ...(parsed.search ? { search: parsed.search } : {}),
    ...(parsed.status ? { status: parsed.status } : {})
  })
  return { ...result, items: result.items.map(entry => ({ ...toPage(entry), hasUnpublishedChanges: entry.meta.hasUnpublishedChanges })) }
}

/** A page with its latest version as `draft`. Permission `collections.website-pages.read`; NOT_FOUND. */
export async function getPage(ctx: ServiceContext, id: string): Promise<PageWithDraft> {
  return withDraft(ctx, await getEntry(ctx, PAGES, id))
}

/** Creates a page, unpublished. Permission `collections.website-pages.create`; its content through the blocks field's gate. */
export async function createPage(ctx: ServiceContext, input: z.input<typeof CreatePageInput>): Promise<PageWithDraft> {
  const { title, slug, seo, content } = parseInput(CreatePageInput, input)
  const data = { title, slug, seo: { title: seo?.title ?? null, description: seo?.description ?? null, image: seo?.image ?? null, noindex: seo?.noindex ?? false, canonical: seo?.canonical ?? null }, content }
  return withDraft(ctx, await createEntry(ctx, PAGES, { data }))
}

/**
 * Saves new content as a new version, from the draft `baseVersionId` (CONFLICT when someone saved in between).
 * Permission `collections.website-pages.update`. Unchanged content keeps the latest version.
 */
export async function saveDraft(ctx: ServiceContext, id: string, input: { content: unknown, baseVersionId: string | null, note?: string }): Promise<PageDraft> {
  const current = await getEntry(ctx, PAGES, id)
  const saved = await saveEntry(ctx, PAGES, current.id, { data: { ...current.data, content: input.content }, baseVersionId: input.baseVersionId, ...(input.note ? { note: input.note } : {}) })
  const version = await getEntryVersion(ctx, PAGES, saved.id, saved.meta.latestVersionId!)
  return { id: version.id, content: asNodeTree((version.data as unknown as PageData).content), data: version.data, createdAt: version.createdAt }
}

/** A page draft's content in another language, with the paths of text that still shows the default language's. */
export async function getPageDraftIn(ctx: ServiceContext, id: string, locale: string): Promise<{ content: NodeTree, missing: string[] }> {
  const entry = await getEntry(ctx, PAGES, id, { locale })
  return { content: asNodeTree(entry.data.content), missing: entry.meta.missing ?? [] }
}

/**
 * Translates the text of one block in a page draft (decision 0015; the AI's `website_translate_block`). Permission
 * `collections.website-pages.update`. Only text props (strings, and repeater items' texts) are taken; the other
 * languages and blocks keep their translations. VALIDATION for the default language, an unknown language or block;
 * CONFLICT when the page changed since it was read (`baseVersionId`).
 */
export async function translatePageBlock(
  ctx: ServiceContext,
  id: string,
  input: { locale: string, blockId: string, props: Record<string, unknown>, baseVersionId?: string | null, note?: string }
): Promise<PageDraft> {
  assertCan(ctx.actor, 'collections.website-pages.update')
  const { languages } = await readSiteSettings(ctx.db)
  if (input.locale === languages.default || !languages.others.some(other => other.code === input.locale)) {
    throw validation('Invalid input', [{ path: 'locale', message: 'One of the site\'s other languages' }])
  }
  const entry = await getEntry(ctx, PAGES, id, { locale: input.locale })
  // In the block view: translations are by block id (decision 0058 keeps them so).
  const loaded = { ...structuredClone(entry.data), content: blockView(entry.data.content) }
  const data = structuredClone(loaded)
  let found = false
  const walk = (nodes: ReturnType<typeof blockView>) => {
    for (const node of nodes) {
      if (node.id === input.blockId) {
        found = true
        for (const [name, value] of Object.entries(input.props)) {
          if (typeof value === 'string' || Array.isArray(value)) (node.props as Record<string, unknown>)[name] = value
        }
      }
      if (node.children) walk(node.children)
    }
  }
  walk(data.content as ReturnType<typeof blockView>)
  if (!found) throw validation('Invalid input', [{ path: 'blockId', message: 'No such block on this page' }])
  const fields = getCollection(PAGES)?.fields ?? []
  const saved = await saveEntry(ctx, PAGES, id, {
    data: toTranslation(fields, data, loaded, new Set(entry.meta.missing ?? [])),
    baseVersionId: input.baseVersionId === undefined ? entry.meta.latestVersionId ?? null : input.baseVersionId,
    locale: input.locale,
    ...(input.note ? { note: input.note } : {})
  })
  const version = await getEntryVersion(ctx, PAGES, id, saved.meta.latestVersionId!, { locale: input.locale })
  return { id: version.id, content: asNodeTree((version.data as unknown as PageData).content), data: version.data, createdAt: version.createdAt }
}

// ─── the page rules (the manifest's save and publish checks, so every route keeps them) ──────────────────────────

/** Paths the site uses itself: a page there would never be shown. */
export const RESERVED_SLUGS = new Set(['account', 'preview', 'pagefind', '_astro', '_server-islands'])

/** The path's segments, for comparing addresses: `news/archive` → ['news', 'archive']. */
const segmentsOf = (path: string) => path.split('/').filter(Boolean)

/** Whether one item path contains the other, by whole segments: `news` and `news/archive` do, `news` and `newsletter` not. */
export function itemPathsOverlap(a: string, b: string): boolean {
  const [short, long] = [segmentsOf(a), segmentsOf(b)].sort((x, y) => x.length - y.length) as [string[], string[]]
  return short.length > 0 && short.every((part, index) => long[index] === part)
}

/**
 * Addresses that would collide with others (second architecture review): a page's slug may not be a path the site
 * uses itself or start with a language's code (`/en/…` is that language's site), an item path not either, and two
 * item paths may not contain one another (`news` and `news/archive`: the items of one would hide the other's). An item
 * template is for a collection with item pages, and each collection has one template (CONFLICT when another page
 * already is).
 */
export const pageSaveCheck: SaveCheck = async (tx, { id, data }) => {
  const issues: { path: string, message: string }[] = []
  const slug = typeof data.slug === 'string' ? segmentsOf(data.slug) : []
  if (slug[0] && RESERVED_SLUGS.has(slug[0])) issues.push({ path: 'slug', message: `"${slug[0]}" is used by the site itself` })
  const { languages } = await readSiteSettings(tx)
  const codes = new Set(languages.others.map(other => other.code))
  if (slug[0] && codes.has(slug[0])) issues.push({ path: 'slug', message: `"${slug[0]}" is the address of a language of the site` })
  const collection = typeof data.templateFor === 'string' && data.templateFor ? data.templateFor : null
  const itemPath = collection && typeof data.itemPath === 'string' ? segmentsOf(data.itemPath) : []
  if (itemPath[0]) {
    if (codes.has(itemPath[0])) issues.push({ path: 'itemPath', message: `"${itemPath[0]}" is the address of a language of the site` })
    else if (RESERVED_SLUGS.has(itemPath[0])) issues.push({ path: 'itemPath', message: `"${itemPath[0]}" is used by the site itself` })
    else {
      const others = await tx.select({ title: websitePages.title, itemPath: websitePages.itemPath }).from(websitePages)
        .where(and(sql`${websitePages.templateFor} IS NOT NULL`, sql`${websitePages.itemPath} IS NOT NULL`, id ? sql`${websitePages.id} <> ${id}` : undefined))
      const clash = others.find(other => itemPathsOverlap(other.itemPath ?? '', data.itemPath as string))
      if (clash) issues.push({ path: 'itemPath', message: `The items of "${clash.title}" are at "${clash.itemPath}": item paths may not contain one another` })
    }
  }
  if (collection) {
    if (!getCollection(collection)?.itemPages) issues.push({ path: 'templateFor', message: `"${collection}" has no item pages` })
    else {
      const [other] = await tx.select({ title: websitePages.title }).from(websitePages)
        .where(and(eq(websitePages.templateFor, collection), id ? sql`${websitePages.id} <> ${id}` : undefined)).limit(1)
      if (other) throw conflict(`"${other.title}" is already the template for these items`)
    }
  }
  return issues
}

/**
 * And among the live pages: a page that stopped being the template in a draft is still the live one until that draft
 * is published, so another page may not go live as a second template for the same items.
 */
export const templatePublishCheck: PublishCheck = async (tx: DbOrTx, { id, data }) => {
  const collection = typeof data.templateFor === 'string' && data.templateFor ? data.templateFor : null
  if (!collection) return []
  const [other] = await tx.select({ title: websitePagesVersions.title }).from(websitePages)
    .innerJoin(websitePagesVersions, eq(websitePages.publishedVersionId, websitePagesVersions.id))
    .where(and(eq(websitePagesVersions.templateFor, collection), sql`${websitePages.id} <> ${id}`)).limit(1)
  return other ? [{ path: 'data.templateFor', message: `"${other.title}" is the live template for these items: publish its change first` }] : []
}
