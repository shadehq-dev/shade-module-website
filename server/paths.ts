import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm'
import {
  getCollection,
  getPublicEntry,
  isAvailable,
  isShadeError,
  languagesOf,
  listPublicEntries,
  pathOf,
  readSiteSettings,
  toIso,
  type AddressSource,
  type DbOrTx,
  type ItemPaths,
  type PublishedAddress,
  type PublishedEntry,
  type PublishedLanguages,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import { PAGES } from '../shared/collections.ts'
import { websitePages, websitePagesVersions, websitePagesVersionsLocales } from './collections.generated.sql.ts'

/*
 * Where the website's entries live (decisions 0005, 0013), given to core's paths registry (the manifest's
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
    // A switched-off plugin's collection has no item pages (decision 0007).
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
  /** Item templates by collection (decision 0013). */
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

/** Every published item of a collection in a language (the read API's own listing, 100 at a time). */
async function allItems(ctx: ServiceContext, collection: string, locale: string, languages: PublishedLanguages): Promise<PublishedEntry[]> {
  const items: PublishedEntry[] = []
  const other = locale === languages.default ? undefined : locale
  for (let page = 1; ; page++) {
    const batch = await listPublicEntries(ctx, collection, { perPage: 100, page, ...(other ? { locale: other } : {}) })
    items.push(...batch.items)
    if (items.length >= batch.total || !batch.items.length) return items
  }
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

type Seo = { title?: string | null, description?: string | null, image?: { mediaId: string } | null, noindex?: boolean, canonical?: string | null }

/** Pages live at their slug (decision 0005); listed first, so a page wins an address an item also has. */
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

/** Items live under their collection's published template (decision 0013): `/<item path>/<item slug>`. */
export const itemAddresses: AddressSource = {
  name: 'website.items',
  covers: collection => !!getCollection(collection)?.itemPages,
  list: async (ctx, languages) => {
    const out: PublishedAddress[] = []
    for (const template of (await itemTemplates(ctx.db, languages)).values()) {
      for (const locale of [languages.default, ...languages.visible]) {
        for (const entry of await allItems(ctx, template.collection, locale, languages)) {
          const slug = itemSlug(template, entry, locale)
          if (!slug) continue
          const seo = (entry.data.seo ?? {}) as Seo
          out.push({ collection: template.collection, id: entry.id, locale, slug, path: pathOf(languages, locale, slug), title: itemTitle(entry), noindex: !!seo.noindex, publishedAt: entry.publishedAt, updatedAt: entry.updatedAt })
        }
      }
    }
    return out
  },
  paths: async (ctx, languages, entries, locale) => {
    const templates = await itemTemplates(ctx.db, languages)
    const out = new Map<string, string>()
    const other = locale === languages.default ? undefined : locale
    for (const link of entries) {
      const template = templates.get(link.collection)
      if (!template) continue
      const entry = await publicItem(ctx, link.collection, link.id, other)
      const slug = entry ? itemSlug(template, entry, locale) : null
      if (slug) out.set(link.id, pathOf(languages, locale, slug))
    }
    return out
  }
}

/**
 * A linked item as the public sees it in a language (`locale` none for the default), or null when it isn't public there
 * (NOT_FOUND: the link is then plain text). Anything else, a database that fails, is thrown, never taken for a missing link.
 */
export async function publicItem(ctx: ServiceContext, collection: string, id: string, locale: string | undefined): Promise<PublishedEntry | null> {
  try {
    return await getPublicEntry(ctx, collection, id, locale ? { locale } : {})
  } catch (error) {
    if (isShadeError(error) && error.code === 'NOT_FOUND') return null
    throw error
  }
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
