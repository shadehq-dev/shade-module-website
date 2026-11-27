import { and, eq, sql } from 'drizzle-orm'
import {
  assertCan,
  conflict,
  createEntry,
  getCollection,
  getEntry,
  getEntryVersion,
  listEntries,
  lockKey,
  parseInput,
  readSiteSettings,
  saveEntry,
  trashedEntryIds,
  validation,
  withDb,
  type DbOrTx,
  type Entry,
  type Paginated,
  type PublishCheck,
  type SaveCheck,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import { asNodeTree, emptyTree, findNode, TreeOperationError, updateNode, walkNodes, type NodeTree, type TreeNode } from '@shadestack/tree'
import type * as z from 'zod'
import { PAGES } from '../shared/collections.ts'
import { CreatePageInput, PageListQuery, PageSeoInput, type Page, type PageDraft, type PageSeo, type PageSummary, type PageWithDraft } from '../shared/pages.ts'
import { groupOf, PageStructuredData, presetsOf, type StructuredDataGroup } from '../shared/structured-data.ts'
import { websitePages, websitePagesVersions } from './collections.generated.sql.ts'

/*
 * Pages are the `website-pages` collection (decision website:0001), written through the collection service like any entries,
 * so every route keeps the page rules below (save and publish checks). These functions are typed views for the
 * plugin's MCP tools. A page's content is a tree of elements and text (editor plan C3), its text in every language.
 */

/** A page version's content as stored: a node tree (its check, `website:tree`, gave it). */
const treeOf = asNodeTree

interface PageData {
  title: string | null
  slug: string | null
  seo: { title: string | null, description: string | null, image: { mediaId: string } | null, noindex: boolean, canonical: string | null } | null
  structuredData: StructuredDataGroup | null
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
  // Kept: core validated the data against the collection when it was saved, and the SDK has no type for a collection's
  // entry data (see the core review notes).
  const data = entry.data as unknown as PageData
  return {
    id: entry.id,
    slug: data.slug ?? '',
    title: data.title ?? '',
    status: entry.meta.status,
    seo: toSeo(data.seo),
    structuredData: presetsOf(data.structuredData),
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
    draft = { id: version.id, content: treeOf(version.data.content), data: version.data, createdAt: version.createdAt }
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

/** Creates a page, unpublished. Permission `collections.website-pages.create`; its content through the content check (`website:tree`). */
export async function createPage(ctx: ServiceContext, input: z.input<typeof CreatePageInput>): Promise<PageWithDraft> {
  const { title, slug, seo, content } = parseInput(CreatePageInput, input)
  const data = { title, slug, seo: { title: seo?.title ?? null, description: seo?.description ?? null, image: seo?.image ?? null, noindex: seo?.noindex ?? false, canonical: seo?.canonical ?? null }, content }
  return withDraft(ctx, await createEntry(ctx, PAGES, { data }))
}

/**
 * Replaces a page's structured data presets as a new version of its draft, from the draft `baseVersionId` (CONFLICT
 * when someone saved in between). Permission `collections.website-pages.update`.
 */
export async function setStructuredData(ctx: ServiceContext, id: string, input: { structuredData: z.input<typeof PageStructuredData>, baseVersionId: string | null }): Promise<PageDraft> {
  const presets = parseInput(PageStructuredData, input.structuredData)
  const current = await getEntry(ctx, PAGES, id)
  const saved = await saveEntry(ctx, PAGES, current.id, { data: { ...current.data, structuredData: groupOf(presets) }, baseVersionId: input.baseVersionId, note: 'AI changed the structured data' })
  const version = await getEntryVersion(ctx, PAGES, saved.id, saved.meta.latestVersionId!)
  return { id: version.id, content: treeOf(version.data.content), data: version.data, createdAt: version.createdAt }
}

/**
 * Sets SEO fields of a page's draft (`PageSeoInput`): in the default language every field, a field left out kept and
 * null clearing it; with `locale` (one of the site's other languages) the title and description in that language
 * only. A new version from the draft `baseVersionId` (CONFLICT when someone saved in between); the field checks are the
 * collection's (a canonical must be an address). Permission `collections.website-pages.update`.
 */
export async function setSeo(ctx: ServiceContext, id: string, input: { seo: z.input<typeof PageSeoInput>, locale?: string, baseVersionId: string | null }): Promise<{ id: string, seo: Record<string, unknown> }> {
  const seo = parseInput(PageSeoInput, input.seo)
  const current = await getEntry(ctx, PAGES, id)
  const stored = (current.data.seo ?? {}) as Record<string, unknown>
  if (input.locale) {
    const { languages } = await readSiteSettings(ctx.db)
    if (!languages.others.some(other => other.code === input.locale)) throw validation('Invalid input', [{ path: 'locale', message: 'Not one of the site\'s other languages' }])
    const shared = (['noindex', 'canonical'] as const).filter(field => seo[field] !== undefined)
    if (shared.length) throw validation('Invalid input', shared.map(field => ({ path: `seo.${field}`, message: 'The same in every language: set it without locale' })))
    const cleared = (['title', 'description'] as const).filter(field => seo[field] === null)
    if (cleared.length) throw validation('Invalid input', cleared.map(field => ({ path: `seo.${field}`, message: 'A language follows the default one where it has no text: give a text' })))
    const text = { ...(seo.title ? { title: seo.title } : {}), ...(seo.description ? { description: seo.description } : {}) }
    const saved = await saveEntry(ctx, PAGES, current.id, { data: { seo: text }, baseVersionId: input.baseVersionId, locale: input.locale, note: 'AI changed the SEO' })
    return { id: saved.meta.latestVersionId!, seo: (await getEntry(ctx, PAGES, id, { locale: input.locale })).data.seo as Record<string, unknown> }
  }
  const next = { ...stored }
  for (const [field, value] of Object.entries(seo)) {
    if (value === undefined) continue
    next[field] = value
  }
  const saved = await saveEntry(ctx, PAGES, current.id, { data: { ...current.data, seo: next }, baseVersionId: input.baseVersionId, note: 'AI changed the SEO' })
  return { id: saved.meta.latestVersionId!, seo: saved.data.seo as Record<string, unknown> }
}

/**
 * Saves new content as a new version, from the draft `baseVersionId` (CONFLICT when someone saved in between).
 * Permission `collections.website-pages.update`. Unchanged content keeps the latest version.
 */
export async function saveDraft(ctx: ServiceContext, id: string, input: { content: unknown, baseVersionId: string | null, note?: string }): Promise<PageDraft> {
  const current = await getEntry(ctx, PAGES, id)
  const saved = await saveEntry(ctx, PAGES, current.id, { data: { ...current.data, content: input.content }, baseVersionId: input.baseVersionId, ...(input.note ? { note: input.note } : {}) })
  const version = await getEntryVersion(ctx, PAGES, saved.id, saved.meta.latestVersionId!)
  return { id: version.id, content: treeOf(version.data.content), data: version.data, createdAt: version.createdAt }
}

/** A text of a tree: a text node's (`attribute` absent) or a translatable attribute's, such as an image's `alt`. */
export interface TreeText {
  nodeId: string
  attribute?: string
}

/** A literal text in every language (`{ nl: 'Hallo' }`), as opposed to a binding or a media library image. */
function translatedOf(value: unknown): Record<string, string> | null {
  const literal = value as { kind?: unknown, value?: unknown } | null
  if (literal?.kind !== 'literal' || !literal.value || typeof literal.value !== 'object' || 'mediaId' in literal.value || 'kind' in literal.value) return null
  return literal.value as Record<string, string>
}

/** The texts of `tree` with nothing in `locale` yet, in the tree's order. */
export function untranslatedTexts(tree: NodeTree, locale: string): TreeText[] {
  const out: TreeText[] = []
  walkNodes(tree, (node) => {
    if (node.type === 'text' && !translatedOf(node.value)?.[locale]) out.push({ nodeId: node.id })
    if (node.type === 'element') {
      for (const [name, value] of Object.entries(node.attributes ?? {})) {
        const text = translatedOf(value)
        if (text && !text[locale]) out.push({ nodeId: node.id, attribute: name })
      }
    }
  })
  return out
}

/** `tree` with `text` as the text of `target` in `locale`; the other languages keep theirs. */
function withText(tree: NodeTree, target: TreeText, locale: string, text: string): NodeTree {
  const node = findNode(tree, target.nodeId)?.node as TreeNode | undefined
  if (!node) throw new TreeOperationError('not-found', `There is no node "${target.nodeId}"`, target.nodeId)
  if (target.attribute === undefined) {
    const current = node.type === 'text' ? translatedOf(node.value) : null
    if (!current) throw new TreeOperationError('field', `"${target.nodeId}" is not a text`, target.nodeId)
    return updateNode(tree, node.id, { value: { kind: 'literal', value: { ...current, [locale]: text } } })
  }
  const attributes = node.type === 'element' ? node.attributes ?? {} : {}
  const current = Object.hasOwn(attributes, target.attribute) ? translatedOf(attributes[target.attribute]) : null
  if (!current) throw new TreeOperationError('field', `"${target.nodeId}" has no text attribute "${target.attribute}"`, target.nodeId)
  return updateNode(tree, node.id, { attributes: { ...attributes, [target.attribute]: { kind: 'literal', value: { ...current, [locale]: text } } } })
}

/**
 * Translates texts of a page draft into another of the site's languages (decision 0008; the AI's
 * `website_translate_texts`): each text node or translatable attribute named gets its text in `locale`; the other
 * languages and texts keep theirs. Permission `collections.website-pages.update`. VALIDATION for the default language,
 * a language the site doesn't have, or a node that isn't such a text; CONFLICT when the draft changed since
 * `baseVersionId`.
 */
/**
 * `tree` with each text given its words in `locale`, one of the site's other languages (VALIDATION for another, or for a
 * node or text the tree lacks): a page's or a header's or footer's, as their translating saves it.
 */
export async function translatedTree(ctx: ServiceContext, tree: NodeTree, locale: string, texts: readonly (TreeText & { text: string })[]): Promise<NodeTree> {
  const { languages } = await readSiteSettings(ctx.db)
  if (locale === languages.default || !languages.others.some(other => other.code === locale)) {
    throw validation('Invalid input', [{ path: 'locale', message: 'One of the site\'s other languages' }])
  }
  let next = tree
  try {
    for (const text of texts) next = withText(next, text, locale, text.text)
  } catch (error) {
    if (error instanceof TreeOperationError) throw validation('Invalid input', [{ path: 'texts', message: error.message }])
    throw error
  }
  return next
}

export async function translatePageTexts(
  ctx: ServiceContext,
  id: string,
  input: { locale: string, texts: readonly (TreeText & { text: string })[], baseVersionId?: string | null, note?: string }
): Promise<PageDraft> {
  assertCan(ctx.actor, 'collections.website-pages.update')
  const page = await getPage(ctx, id)
  const tree = await translatedTree(ctx, page.draft?.content ?? emptyTree(), input.locale, input.texts)
  return saveDraft(ctx, page.id, {
    content: tree,
    baseVersionId: input.baseVersionId === undefined ? page.draft?.id ?? null : input.baseVersionId,
    ...(input.note ? { note: input.note } : {})
  })
}

// ─── the page rules (the manifest's save and publish checks, so every route keeps them) ──────────────────────────

/** Paths the site uses itself: a page there would never be shown. The account is pages of the site (layout plan step 2). */
export const RESERVED_SLUGS = new Set(['preview', 'pagefind', '_astro', '_server-islands'])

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
 * already is; the database's unique index holds it too, W5).
 * A save that the item paths concern (a template's, or a page's whose slug has more than one segment) first takes the
 * plugin's lock `item-paths` (`lockKey`, W5): two such saves at once wait for each other, so the second sees the first.
 */
export const pageSaveCheck: SaveCheck = async (tx, { id, data }, ctx) => {
  const issues: { path: string, message: string }[] = []
  const structured = data.structuredData as StructuredDataGroup | null | undefined
  if (structured?.application && !structured.applicationCategory) issues.push({ path: 'structuredData.applicationCategory', message: 'A software application needs its category' })
  const slug = typeof data.slug === 'string' ? segmentsOf(data.slug) : []
  const isTemplate = typeof data.templateFor === 'string' && !!data.templateFor
  if (slug.length > 1 || isTemplate) await lockKey(withDb(ctx, tx), 'item-paths')
  if (slug[0] && RESERVED_SLUGS.has(slug[0])) issues.push({ path: 'slug', message: `"${slug[0]}" is used by the site itself` })
  const { languages } = await readSiteSettings(tx)
  const codes = new Set(languages.others.map(other => other.code))
  if (slug[0] && codes.has(slug[0])) issues.push({ path: 'slug', message: `"${slug[0]}" is the address of a language of the site` })
  if (slug.length > 1) {
    // A page under an item path is found before the item page there, which it would hide.
    const templates = await tx.select({ itemPath: websitePages.itemPath }).from(websitePages)
      .where(and(sql`${websitePages.templateFor} IS NOT NULL`, sql`${websitePages.itemPath} IS NOT NULL`, id ? sql`${websitePages.id} <> ${id}` : undefined))
    const under = templates.find((other) => {
      const base = segmentsOf(other.itemPath ?? '')
      return base.length > 0 && base.length < slug.length && base.every((part, index) => slug[index] === part)
    })
    if (under) issues.push({ path: 'slug', message: `"${data.slug as string}" is under "${under.itemPath}", where the items have their pages: it would hide an item page` })
  }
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
      const [other] = await tx.select({ id: websitePages.id, title: websitePages.title }).from(websitePages)
        .where(and(eq(websitePages.templateFor, collection), id ? sql`${websitePages.id} <> ${id}` : undefined)).limit(1)
      // A page in the trash keeps being the template until it is restored or deleted forever (decision 0008 point 14).
      if (other) throw conflict((await trashedEntryIds(tx, PAGES, [other.id])).has(other.id)
        ? `"${other.title}" in the trash is the template for these items still: restore it, or delete it forever first`
        : `"${other.title}" is already the template for these items`)
    }
  }
  return issues
}

/**
 * And among the live pages: a page that stopped being the template in a draft is still the live one until that draft
 * is published, so another page may not go live as a second template for the same items. A template's publish takes
 * the plugin's lock `item-paths` first, as its save does (W5): two templates going live at once wait for each other,
 * so the second sees the first.
 */
export const templatePublishCheck: PublishCheck = async (tx: DbOrTx, { id, data }, ctx) => {
  const collection = typeof data.templateFor === 'string' && data.templateFor ? data.templateFor : null
  if (!collection) return []
  await lockKey(withDb(ctx, tx), 'item-paths')
  const [other] = await tx.select({ title: websitePagesVersions.title }).from(websitePages)
    .innerJoin(websitePagesVersions, eq(websitePages.publishedVersionId, websitePagesVersions.id))
    .where(and(eq(websitePagesVersions.templateFor, collection), sql`${websitePages.id} <> ${id}`)).limit(1)
  return other ? [{ path: 'data.templateFor', message: `"${other.title}" is the live template for these items: publish its change first` }] : []
}
