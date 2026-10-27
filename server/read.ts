import {
  assertCan,
  bindTemplate,
  blockView,
  findEntryLinks,
  findMediaReferences,
  fontFacesCss,
  getCollection,
  getEntryVersion,
  getPublicEntry,
  getPublicMediaById,
  languagesOf,
  listPublicEntries,
  notFound,
  pathOf,
  publicAddresses,
  readPreviewToken,
  readSiteSettings,
  settingsIn,
  themeToCss,
  toIso,
  unauthorized,
  withoutUnavailableBlocks,
  type BlockTree,
  type PublishedEntry,
  type PublishedLanguages,
  type PublishedPage,
  type PublishedPageSummary,
  type ServiceContext,
  type SiteSettings
} from '@shadestack/plugin-sdk/server'
import { PAGES } from '../shared/collections'
import { getPublishedLayout } from './layout'
import { itemSlug, itemTemplates, itemTitle, pathIn, pathIndex, type ItemTemplate, type PathIndex } from './paths'
import { listPublicRedirects } from './redirects'
import { compiledStylesCss } from './styles'
import { readClientCss, readThemeTokens } from './theme'

/*
 * The website's read models (decision 0013), the plugin's part of the read API (the manifest's `read`): its pages, the
 * layout and theme in the site data, redirects, the theme's and the styles' CSS, and drafts for /preview. Served
 * under the plugin's prefix, where SHADE's site and the framework packages read them (`/api/v1/content/website/pages`
 * …), in the shapes core keeps for them (`PublishedPage`, `PublishedSiteData`). They run as the plugin's reader, behind a read or build token: they read what the
 * manifest's `uses` lists, and never serve drafts except through a preview token this plugin signed.
 *
 * Languages (decision 0005): the default language lives at `/<slug>`, every visible other language at `/<code>/<slug>`.
 * Hidden languages ("being prepared") are not public; preview links can show them.
 */

type Data = Record<string, unknown>
type Seo = { title?: string | null, description?: string | null, image?: { mediaId: string } | null, noindex?: boolean, canonical?: string | null }

/** A public language: the default when missing; NOT_FOUND for hidden or unknown codes. */
function publicLocale(languages: PublishedLanguages, locale: string | undefined): string {
  if (!locale || locale === languages.default) return languages.default
  if (!languages.visible.includes(locale)) throw notFound(`The site has no language "${locale}"`)
  return locale
}

// ─── links ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Paths of linked entries in a language, by id: pages by the path index, items through their collection's template
 * (decision 0013). Entries that are not public there are left out (the site renders the link as plain text).
 */
async function entryPaths(ctx: ServiceContext, index: PathIndex, links: readonly { collection: string, id: string }[], locale: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const other = locale === index.languages.default ? undefined : locale
  for (const link of links) {
    if (out.has(link.id)) continue
    if (link.collection === PAGES) {
      const path = pathIn(index, link.id, locale)
      if (path) out.set(link.id, path)
      continue
    }
    const template = index.templates.get(link.collection)
    if (!template) continue
    const entry = await getPublicEntry(ctx, link.collection, link.id, other ? { locale: other } : {}).catch(() => null)
    const slug = entry ? itemSlug(template, entry, locale) : null
    if (slug) out.set(link.id, pathOf(index.languages, locale, slug))
  }
  return out
}

/** The public path of every entry linked from `values` (navigation, footer, a page's blocks), by the entry's id. */
async function linksIn(ctx: ServiceContext, index: PathIndex, values: unknown[], locale: string): Promise<Record<string, string>> {
  return Object.fromEntries(await entryPaths(ctx, index, values.flatMap(value => findEntryLinks(value)), locale))
}

// ─── the site data ───────────────────────────────────────────────────────────────────────────────

/**
 * The website's part of the site data in a language (`read.site`): the theme with its web fonts, the published
 * navigation and footer, the paths of the pages they link to, and the client's CSS. The theme's web fonts: the address
 * of each file (the build copies them into the site), WOFF2 files only.
 */
export async function siteParts(ctx: ServiceContext, locale: string): Promise<Record<string, unknown>> {
  const languages = languagesOf(await readSiteSettings(ctx.db))
  const other = locale === languages.default ? undefined : locale
  const [theme, navigation, footer, index, clientCss] = await Promise.all([
    readThemeTokens(ctx.db),
    getPublishedLayout(ctx, 'navigation', other),
    getPublishedLayout(ctx, 'footer', other),
    pathIndex(ctx.db, languages),
    readClientCss(ctx.db)
  ])
  const files = theme.webFonts.length ? await getPublicMediaById(ctx, theme.webFonts.map(font => font.mediaId)) : {}
  const fontFaces = theme.webFonts.flatMap((font) => {
    const file = files[font.mediaId]
    return file && file.mime === 'font/woff2' ? [{ family: font.family, url: file.url, weight: font.weight, style: font.style }] : []
  })
  return { theme, fontFaces, navigation, footer, links: await linksIn(ctx, index, [navigation, footer], locale), clientCss }
}

/** The theme as CSS variables, with the web fonts, as the Astro site uses it (decision 0017). */
export async function themeCss(ctx: ServiceContext): Promise<Response> {
  assertCan(ctx.actor, 'content.read')
  const parts = await siteParts(ctx, languagesOf(await readSiteSettings(ctx.db)).default)
  const css = fontFacesCss(parts.fontFaces as Parameters<typeof fontFacesCss>[0]) + themeToCss(parts.theme as Parameters<typeof themeToCss>[0])
  return new Response(css, { headers: { 'content-type': 'text/css; charset=utf-8' } })
}

/** The site's styles as the last publish compiled them (decision 0015): empty until a page is published. */
export async function stylesCss(ctx: ServiceContext): Promise<Response> {
  assertCan(ctx.actor, 'content.read')
  return new Response(await compiledStylesCss(ctx.db), { headers: { 'content-type': 'text/css; charset=utf-8' } })
}

// ─── pages ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Every public address in every public language (core's paths registry: the website's pages and item pages, and any
 * other plugin's), for the site's paths and the sitemap. Permission `content.read`.
 */
export async function listPublicPages(ctx: ServiceContext): Promise<PublishedPageSummary[]> {
  assertCan(ctx.actor, 'content.read')
  const addresses = await publicAddresses(ctx, languagesOf(await readSiteSettings(ctx.db)))
  return addresses.map(({ collection: _collection, ...page }) => page)
}

/** The item template whose path the slug is under, and the item's own slug. The longest path wins (`news/archive` before `news`). */
function templateFor(index: PathIndex, locale: string, slug: string): { template: ItemTemplate, own: string } | null {
  const templates = [...index.templates.values()].sort((a, b) => (b.bases[locale]?.length ?? 0) - (a.bases[locale]?.length ?? 0))
  for (const template of templates) {
    const base = `${template.bases[locale]}/`
    if (slug.startsWith(base) && slug.length > base.length) return { template, own: slug.slice(base.length) }
  }
  return null
}

/** The item a page is built for, as the site binds it (`PublishedPage.item`). */
function asItem(entry: PublishedEntry) {
  return { id: entry.id, collection: entry.collection, data: entry.data, media: entry.media, links: entry.links }
}

/**
 * A published page by its slug in a language (`""` = home), fully resolved for rendering. Permissions `content.read`,
 * `media.read`. NOT_FOUND when no published page has that slug there.
 */
export async function getPublicPage(ctx: ServiceContext, slug: string, locale?: string): Promise<PublishedPage> {
  assertCan(ctx.actor, 'content.read')
  assertCan(ctx.actor, 'media.read')
  const settings = await readSiteSettings(ctx.db)
  const languages = languagesOf(settings)
  const code = publicLocale(languages, locale)
  const index = await pathIndex(ctx.db, languages)
  const id = index.bySlug.get(code)?.get(slug)
  const page = id ? index.pages.get(id) : undefined
  if (id && page) return resolvePage(ctx, settings, index, id, page.versionId, code, false)
  // An item page: `/<item path>/<item slug>` built from its collection's template.
  const found = templateFor(index, code, slug)
  if (!found) throw notFound('Page not found')
  const entry = await getPublicEntry(ctx, found.template.collection, found.own, code === languages.default ? {} : { locale: code })
  if (itemSlug(found.template, entry, code) !== slug) throw notFound('Page not found')
  return resolvePage(ctx, settings, index, found.template.pageId, found.template.versionId, code, false, entry)
}

/**
 * An item's SEO: its own `seo` group when it has one (title, description, image, noindex), else its title; the
 * description falls back to its first long text field (a post's summary), the image to its first image field.
 */
function itemSeo(entry: PublishedEntry): Seo {
  const fields = getCollection(entry.collection)?.fields ?? []
  const own = (entry.data.seo ?? {}) as Seo
  const firstOf = (kind: string) => {
    const field = fields.find(candidate => candidate.kind === kind)
    return field ? entry.data[field.name] : undefined
  }
  const summary = firstOf('textarea')
  const image = firstOf('image') as { mediaId: string } | null | undefined
  return {
    title: own.title || itemTitle(entry),
    description: own.description || (typeof summary === 'string' ? summary : null),
    image: own.image ?? image ?? null,
    noindex: !!own.noindex
  }
}

/** An item's page path in another language, if it is public there. */
async function itemPathIn(ctx: ServiceContext, index: PathIndex, entry: PublishedEntry, locale: string): Promise<string | undefined> {
  const template = index.templates.get(entry.collection)
  if (!template) return undefined
  try {
    const there = await getPublicEntry(ctx, entry.collection, entry.id, locale === index.languages.default ? {} : { locale })
    const slug = itemSlug(template, there, locale)
    return slug && !index.bySlug.get(locale)?.has(slug) ? pathOf(index.languages, locale, slug) : undefined
  } catch {
    return undefined
  }
}

/**
 * The shared resolution of `getPublicPage` and `getPreviewPage`: a page version in a language, with SEO defaults
 * applied, its media inlined and its page links as paths.
 */
async function resolvePage(ctx: ServiceContext, settings: SiteSettings, index: PathIndex, pageId: string, versionId: string, locale: string, preview: boolean, entry?: PublishedEntry): Promise<PublishedPage> {
  const version = await getEntryVersion(ctx, PAGES, pageId, versionId, locale === index.languages.default ? {} : { locale })
  const data: Data = version.data
  // An item page: the template's blocks show the item's fields; its SEO comes from the item.
  const item = entry ? asItem(entry) : undefined
  // Blocks of plugins that are off stay in the page but never reach the site (decision 0007). The site reads the
  // block view of the stored node tree (decision 0014): its renderers render blocks as before.
  const visibleContent = withoutUnavailableBlocks(blockView(data.content))
  const content = (item ? bindTemplate(visibleContent, item) : visibleContent) as BlockTree
  const seo = (item ? itemSeo(entry!) : data.seo ?? {}) as Seo
  const slug = item ? `${(index.templates.get(entry!.collection)?.bases[locale]) ?? ''}/${String(entry!.data[getCollection(entry!.collection)?.slugField ?? ''] ?? '')}` : (data.slug as string | null) ?? ''
  const path = item ? pathOf(index.languages, locale, slug) : pathIn(index, pageId, locale) ?? pathOf(index.languages, locale, slug)
  const imageId = seo.image?.mediaId ?? settings.defaultSeo.image?.mediaId ?? null
  const media = {
    ...item?.media,
    ...await getPublicMediaById(ctx, [...findMediaReferences(content).map(ref => ref.mediaId), ...(imageId ? [imageId] : [])], locale === index.languages.default ? undefined : locale)
  }
  const alternates: Record<string, string> = {}
  for (const code of [index.languages.default, ...index.languages.visible]) {
    const other = item ? await itemPathIn(ctx, index, entry!, code) : pathIn(index, pageId, code)
    if (other) alternates[code] = other
  }
  const title = item ? itemTitle(entry!) : (data.title as string | null) ?? ''
  const published = index.pages.get(pageId)
  return {
    id: pageId,
    locale,
    slug,
    path,
    alternates,
    title,
    seo: {
      // The page's language's template and description, else the default language's (known issue 3.7).
      title: settingsIn(settings, locale).titleTemplate.replace('%s', seo.title || title),
      description: seo.description || settingsIn(settings, locale).description,
      image: imageId ? media[imageId] ?? null : null,
      noindex: preview || !!seo.noindex,
      canonical: seo.canonical || `${settings.siteUrl}${path === '/' ? '' : path}`
    },
    content,
    media,
    links: { ...item?.links, ...await linksIn(ctx, index, [content], locale) },
    ...(item ? { item } : {}),
    // A draft in preview has no publication yet: its version's time stands in. Item pages: the item's.
    publishedAt: entry && !preview ? entry.publishedAt : published ? toIso(published.publishedAt) : version.createdAt,
    updatedAt: entry && !preview ? entry.updatedAt : published ? toIso(published.updatedAt) : version.createdAt
  }
}

// ─── preview ─────────────────────────────────────────────────────────────────────────────────────

/**
 * A draft for the site's /preview route.
 * - `readPreviewToken(ctx, token)`: a token this plugin signed, not expired; `null` → UNAUTHORIZED "Preview link
 *   expired" (another plugin's token included).
 * - The page version named in the token (NOT_FOUND when the page or version is gone), resolved like `getPublicPage`
 *   in the token's language (hidden languages too), with `seo.noindex` forced on.
 */
export async function getPreviewPage(ctx: ServiceContext, token: string): Promise<PublishedPage> {
  assertCan(ctx.actor, 'content.read')
  const payload = readPreviewToken(ctx, token)
  if (!payload) throw unauthorized('Preview link expired')
  const settings = await readSiteSettings(ctx.db)
  const languages = languagesOf(settings)
  // Preview may show a hidden language: add it to this index only.
  const locale = payload.locale ?? languages.default
  const withPreviewed = locale === languages.default || languages.visible.includes(locale) ? languages : { ...languages, visible: [...languages.visible, locale] }
  const index = await pathIndex(ctx.db, withPreviewed)
  // An item template shows its newest published item (or none: bindings stay empty).
  const version = await getEntryVersion(ctx, PAGES, payload.subject, payload.versionId)
  const collection = typeof version.data.templateFor === 'string' ? version.data.templateFor : null
  if (collection) {
    const sample = await listPublicEntries(ctx, collection, { perPage: 1, page: 1, ...(locale === languages.default ? {} : { locale }) }).catch(() => null)
    const entry: PublishedEntry = sample?.items[0] ?? { id: payload.subject, collection, data: {}, media: {}, links: {}, publishedAt: version.createdAt, updatedAt: version.createdAt }
    return resolvePage(ctx, settings, index, payload.subject, payload.versionId, locale, true, entry)
  }
  return resolvePage(ctx, settings, index, payload.subject, payload.versionId, locale, true)
}

/**
 * A draft for the site's edit route, the website editor's canvas (decision 0021): the page as `getPreviewPage` gives it,
 * and the version's stored node tree in the token's language, which the edit route renders with `@shadestack/render`
 * in edit mode (the editor then sends its unsaved tree in its place). Same token rules as `getPreviewPage`.
 */
export async function getCanvasPage(ctx: ServiceContext, token: string): Promise<PublishedPage & { tree: unknown }> {
  const page = await getPreviewPage(ctx, token)
  const payload = readPreviewToken(ctx, token)!
  const version = await getEntryVersion(ctx, PAGES, payload.subject, payload.versionId, payload.locale ? { locale: payload.locale } : {})
  return { ...page, tree: version.data.content ?? null }
}

// The redirects' read model is with redirects.
export { listPublicRedirects }
// Item templates, for the routes that need them.
export { itemTemplates }
