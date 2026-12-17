import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm'
import {
  getCollection,
  isAvailable,
  languagesOf,
  listPublishedSummaries,
  pathOf,
  readSiteSettings,
  toIso,
  type AddressSource,
  type DbOrTx,
  type ItemPaths,
  type PublishedAddress,
  type PublishedEntry,
  type PublishedLanguages,
  type PublishedSummary,
  type ServiceContext
} from '@shadestack/module-sdk/server'
import { PAGES } from '../shared/collections.ts'
import { websitePages, websitePagesVersions, websitePagesVersionsLocales } from './collections.generated.sql.ts'

/*
 * Where the website's entries live (decisions 0008, website:0001), given to core's paths registry (the manifest's
 * `paths`): pages at their slug in every public language, and the items of every collection with item pages under
 * that collection's published template (`/<item path>/<item slug>`, the item path translated like a slug). Read by
 * the read models, links, redirects and the sitemap alike.
 */

/** A collection's published item template. */
export interface ItemTemplate {
  collection: string
  pageId: string
  versionId: string
  /** The item path in every public language (translated, or the default language's). */
  bases: Record<string, string>
}

/** Published item templates by collection. */
export async function itemTemplates(db: DbOrTx, languages: PublishedLanguages): Promise<Map<string, ItemTemplate>> {
  const rows = await db
    .select({ id: websitePages.id, versionId: websitePagesVersions.id, collection: websitePagesVersions.templateFor, base: websitePagesVersions.itemPath })
    .from(websitePages)
    .innerJoin(websitePagesVersions, eq(websitePages.publishedVersionId, websitePagesVersions.id))
    .where(and(isNotNull(websitePagesVersions.templateFor), isNotNull(websitePagesVersions.itemPath)))
    // Two live templates for one collection are refused at publish; should old data hold two, the first one wins.
    .orderBy(asc(websitePages.publishedAt), asc(websitePages.id))
  const translated = rows.length && languages.visible.length
    ? await db.select({ parentId: websitePagesVersionsLocales.parentId, locale: websitePagesVersionsLocales.locale, base: websitePagesVersionsLocales.itemPath })
        .from(websitePagesVersionsLocales)
        .where(and(inArray(websitePagesVersionsLocales.parentId, rows.map(row => row.versionId)), inArray(websitePagesVersionsLocales.locale, languages.visible)))
    : []
  const templates = new Map<string, ItemTemplate>()
  for (const row of rows) {
    // A switched-off module's collection has no item pages (decision 0011).
    if (!row.collection || !row.base || !isAvailable(row.collection) || templates.has(row.collection)) continue
    const bases: Record<string, string> = { [languages.default]: row.base }
    for (const code of languages.visible) bases[code] = translated.find(entry => entry.parentId === row.versionId && entry.locale === code)?.base || row.base
    templates.set(row.collection, { collection: row.collection, pageId: row.id, versionId: row.versionId, bases })
  }
  return templates
}

/** Published pages and their slug and path in every public language. Item templates are not pages there. */
export interface PathIndex {
  languages: PublishedLanguages
  /** Item templates by collection (decision website:0001). */
  templates: Map<string, ItemTemplate>
  pages: Map<string, { versionId: string, noindex: boolean, publishedAt: Date, updatedAt: Date, titles: Record<string, string>, slugs: Record<string, string> }>
  /** locale → slug → page id. */
  bySlug: Map<string, Map<string, string>>
}

export async function pathIndex(db: DbOrTx, languages: PublishedLanguages): Promise<PathIndex> {
  const published = await db
    .select({ id: websitePages.id, publishedAt: websitePages.publishedAt, versionId: websitePagesVersions.id, slug: websitePagesVersions.slug, title: websitePagesVersions.title, noindex: websitePagesVersions.seoNoindex, versionCreatedAt: websitePagesVersions.versionCreatedAt, templateFor: websitePagesVersions.templateFor })
    .from(websitePages)
    .innerJoin(websitePagesVersions, eq(websitePages.publishedVersionId, websitePagesVersions.id))
    .where(and(isNotNull(websitePages.publishedVersionId), isNotNull(websitePagesVersions.slug)))
    // Two live pages with one slug are refused at publish; should old data hold two, the first published keeps it.
    .orderBy(asc(websitePages.publishedAt), asc(websitePages.id))
    .then(rows => rows.filter(row => !row.templateFor))
  const translated = published.length && languages.visible.length
    ? await db.select({ parentId: websitePagesVersionsLocales.parentId, locale: websitePagesVersionsLocales.locale, slug: websitePagesVersionsLocales.slug, title: websitePagesVersionsLocales.title })
        .from(websitePagesVersionsLocales)
        .where(and(inArray(websitePagesVersionsLocales.parentId, published.map(row => row.versionId)), inArray(websitePagesVersionsLocales.locale, languages.visible)))
    : []
  const byVersion = new Map<string, Record<string, { slug: string | null, title: string | null }>>()
  for (const row of translated) byVersion.set(row.parentId, { ...byVersion.get(row.parentId), [row.locale]: { slug: row.slug, title: row.title } })

  const index: PathIndex = { languages, templates: await itemTemplates(db, languages), pages: new Map(), bySlug: new Map() }
  for (const row of published) {
    const own = byVersion.get(row.versionId) ?? {}
    const slugs: Record<string, string> = { [languages.default]: row.slug ?? '' }
    const titles: Record<string, string> = { [languages.default]: row.title ?? '' }
    for (const code of languages.visible) {
      slugs[code] = own[code]?.slug || (row.slug ?? '')
      titles[code] = own[code]?.title || (row.title ?? '')
    }
    index.pages.set(row.id, { versionId: row.versionId, noindex: row.noindex ?? false, publishedAt: row.publishedAt ?? row.versionCreatedAt, updatedAt: row.versionCreatedAt, titles, slugs })
  }
  // Translated slugs claim their path first; a fallback slug that collides with one is left out in that language.
  for (const code of [languages.default, ...languages.visible]) {
    const map = new Map<string, string>()
    for (const [id, page] of index.pages) {
      if ((code === languages.default || byVersion.get(page.versionId)?.[code]?.slug) && !map.has(page.slugs[code]!)) map.set(page.slugs[code]!, id)
    }
    for (const [id, page] of index.pages) if (!map.has(page.slugs[code]!)) map.set(page.slugs[code]!, id)
    index.bySlug.set(code, map)
  }
  return index
}

/** The path of a page in a language, if it is public there. */
export function pathIn(index: PathIndex, pageId: string, locale: string): string | undefined {
  const page = index.pages.get(pageId)
  if (!page) return undefined
  const slug = page.slugs[locale] ?? page.slugs[index.languages.default]!
  return index.bySlug.get(locale)?.get(slug) === pageId ? pathOf(index.languages, locale, slug) : undefined
}

/** `seo.noindex` when the collection has it and its public API gives it: whether an item hides from search engines. */
function noindexField(collection: string): string[] {
  const config = getCollection(collection)
  const seo = config?.fields.find(field => field.name === 'seo')
  const has = seo?.kind === 'group' && seo.fields.some(field => field.name === 'noindex' && field.kind === 'toggle')
  const shown = !config?.publicApi || !config.publicApi.fields || config.publicApi.fields.includes('seo')
  return has && shown ? ['seo.noindex'] : []
}

/**
 * Every page of a paged read (RS5i): the first page and each `next` after it, until the last, in the list's order.
 * Exported for the tests.
 */
export async function allPages<T>(read: (page: number) => Promise<{ items: T[], next?: number }>): Promise<T[]> {
  const all: T[] = []
  for (let page = 1;;) {
    const result = await read(page)
    all.push(...result.items)
    if (!result.next) return all
    page = result.next
  }
}

/**
 * Published items of a collection in a language, without their content (core's light read): all of them, or the `ids`
 * asked for. RS5i pages the read, so the biggest page the API allows is asked for and `next` is followed until the
 * last page.
 */
function items(ctx: ServiceContext, collection: string, locale: string, languages: PublishedLanguages, ids?: string[]): Promise<PublishedSummary[]> {
  const other = locale === languages.default ? undefined : locale
  return allPages(page => listPublishedSummaries(ctx, collection, { ...(other ? { locale: other } : {}), ...(ids ? { ids } : {}), fields: noindexField(collection), perPage: 500, page }))
}

/**
 * The item page paths of linked entries in a language, by id: one read per collection with item pages, however many
 * links there are. Links to other collections, and items that are not public, are left out.
 */
export async function itemLinkPaths(ctx: ServiceContext, templates: Map<string, ItemTemplate>, languages: PublishedLanguages, links: readonly { collection: string, id: string }[], locale: string): Promise<Map<string, string>> {
  const byCollection = new Map<string, Set<string>>()
  for (const link of links) {
    if (templates.has(link.collection)) byCollection.set(link.collection, (byCollection.get(link.collection) ?? new Set()).add(link.id))
  }
  const out = new Map<string, string>()
  for (const [collection, ids] of byCollection) {
    const template = templates.get(collection)!
    for (const item of await items(ctx, collection, locale, languages, [...ids])) {
      if (item.slug) out.set(item.id, pathOf(languages, locale, `${template.bases[locale]}/${item.slug}`))
    }
  }
  return out
}

/** An item's page slug in a language: `nieuws/<slug>`; null without a slug. */
export function itemSlug(template: ItemTemplate, entry: PublishedEntry, locale: string): string | null {
  const slugField = getCollection(template.collection)?.slugField
  const own = slugField ? entry.data[slugField] : null
  if (typeof own !== 'string' || !own) return null
  return `${template.bases[locale]}/${own}`
}

export function itemTitle(entry: PublishedEntry): string {
  const titleField = getCollection(entry.collection)?.titleField
  return String((titleField ? entry.data[titleField] : null) ?? '')
}

/** Pages live at their slug (decision 0008); listed first, so a page wins an address an item also has. */
export const pageAddresses: AddressSource = {
  name: 'website.pages',
  covers: collection => collection === PAGES,
  list: async (ctx, languages) => {
    const index = await pathIndex(ctx.db, languages)
    const out: PublishedAddress[] = []
    for (const locale of [languages.default, ...languages.visible]) {
      for (const [id, page] of index.pages) {
        const path = pathIn(index, id, locale)
        if (path) out.push({ collection: PAGES, id, locale, slug: page.slugs[locale]!, path, title: page.titles[locale]!, noindex: page.noindex, publishedAt: toIso(page.publishedAt), updatedAt: toIso(page.updatedAt) })
      }
    }
    return out
  },
  paths: async (ctx, languages, entries, locale) => {
    const index = await pathIndex(ctx.db, languages)
    return new Map(entries.flatMap((entry) => {
      const path = pathIn(index, entry.id, locale)
      return path ? [[entry.id, path] as const] : []
    }))
  }
}

/** The addresses of a template's items in every public language: all of them, or the `ids` asked for. */
async function templateAddresses(ctx: ServiceContext, languages: PublishedLanguages, template: ItemTemplate, ids?: string[]): Promise<PublishedAddress[]> {
  const out: PublishedAddress[] = []
  for (const locale of [languages.default, ...languages.visible]) {
    for (const item of await items(ctx, template.collection, locale, languages, ids)) {
      if (!item.slug) continue
      const slug = `${template.bases[locale]}/${item.slug}`
      out.push({ collection: template.collection, id: item.id, locale, slug, path: pathOf(languages, locale, slug), title: item.title ?? '', noindex: item.fields['seo.noindex'] === true, publishedAt: item.publishedAt, updatedAt: item.updatedAt })
    }
  }
  return out
}

/** Items live under their collection's published template (decision website:0001): `/<item path>/<item slug>`. */
export const itemAddresses: AddressSource = {
  name: 'website.items',
  covers: collection => !!getCollection(collection)?.itemPages,
  list: async (ctx, languages) => {
    const out: PublishedAddress[] = []
    for (const template of (await itemTemplates(ctx.db, languages)).values()) out.push(...await templateAddresses(ctx, languages, template))
    return out
  },
  paths: async (ctx, languages, entries, locale) => itemLinkPaths(ctx, await itemTemplates(ctx.db, languages), languages, entries, locale),
  // An item's publish moves only its own addresses; a live template's publish may move every item of its collection (its
  // item path), so that one reads them all, and so does a page that was ever a template: its unpublish, or a publish
  // that made it a plain page, takes its items off the list. Any other page's publish moves no item.
  moved: async (ctx, languages, entry) => {
    const templates = await itemTemplates(ctx.db, languages)
    if (entry.collection === PAGES) return [...templates.values()].some(template => template.pageId === entry.id) || await wasTemplate(ctx.db, entry.id) ? null : []
    const template = templates.get(entry.collection)
    return template ? templateAddresses(ctx, languages, template, [entry.id]) : []
  }
}

/** Whether a version of the page `id` was a template once (a page stops being one by a publish or an unpublish). */
async function wasTemplate(db: DbOrTx, id: string): Promise<boolean> {
  const [row] = await db.select({ id: websitePagesVersions.id }).from(websitePagesVersions)
    .where(and(eq(websitePagesVersions.parentId, id), isNotNull(websitePagesVersions.templateFor))).limit(1)
  return !!row
}

/** The path of a collection's items in a language, for data sources (`DataItem.path`): null without a published template. */
export const itemPaths: ItemPaths = async (db, collection, locale) => {
  const languages = languagesOf(await readSiteSettings(db))
  const template = (await itemTemplates(db, languages)).get(collection)
  if (!template) return null
  const code = locale ?? languages.default
  const base = template.bases[code] ?? template.bases[languages.default]!
  return slug => pathOf(languages, code, `${base}/${slug}`)
}
