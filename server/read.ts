import {
  accountApiUrl,
  assertCan,
  findEntryLinks,
  findMediaReferences,
  getCollection,
  getEntryVersion,
  getPublicEntry,
  getPublicMediaById,
  isAvailable,
  languagesOf,
  listPublicEntries,
  notFound,
  pathOf,
  moduleCache,
  publicAddresses,
  readPreviewToken,
  readSiteSettings,
  settingsIn,
  toIso,
  unauthorized,
  type PublishedEntry,
  type PublishedLanguages,
  type PublishedPageSummary,
  type ModuleCache,
  type ServiceContext,
  type SiteSettings
} from '@shadestack/module-sdk/server'
import { createHash } from 'node:crypto'
import { asNodeTree, emptyTree, type NodeTree } from '@shadestack/tree'
import { eq } from 'drizzle-orm'
import { FOOTER, NAVIGATION, PAGES, pages } from '../shared/collections.ts'
import { bindableValues } from '../shared/bindings.ts'
import { websitePagesVersions, websiteParts } from './collections.generated.sql.ts'
import { componentMedia, componentsForTrees } from './components.ts'
import { interactionsOfPage, publishedInteractions } from './interactions.ts'
import { websiteComponents, websiteComponentStyles } from './website.sql.ts'
import { getPublishedLayout } from './layout.ts'
import { partFor } from './parts.ts'
import { itemLinkPaths, itemSlug, itemTemplates, itemTitle, pathIn, pathIndex, type ItemTemplate, type PathIndex } from './paths.ts'
import { listPublicRedirects } from './redirects.ts'
import { breadcrumbsOf, structuredDataOf } from './structured-data.ts'
import { compiledStylesCss, localStyledNodes, partStyledNodes, PART_TREE } from './styles.ts'
import { readPublishedTheme } from './theme.ts'
import { SOCIAL_IMAGE_HEIGHT, SOCIAL_IMAGE_WIDTH, socialImageInput, socialImageKey, socialImagePng } from './social-image.ts'
import { sourceItemValue, type PublishedPage } from '@shadestack/render/published'
import { fontFacesCss, themeToCss } from '@shadestack/styles'

/*
 * The website's read models (decision website:0001), the module's part of the read API (the manifest's `read`): its pages, the
 * layout and theme in the site data, redirects, the theme's and the styles' CSS, and drafts for /preview. Served
 * under the module's prefix, where SHADE's site and the framework packages read them (`/api/v1/content/website/pages`
 * …), in `@shadestack/render`'s shapes (`PublishedPage`, `PublishedLayout`, `PublishedTheme` for its keys of core's
 * `PublishedSiteData`). They run as the module's reader, behind a read or build token: they read what the
 * manifest's `uses` lists, and never serve drafts except through a preview token this module signed.
 *
 * Languages (decision 0008): the default language lives at `/<slug>`, every visible other language at `/<code>/<slug>`.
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
 * (decision website:0001). Entries that are not public there are left out (the site renders the link as plain text).
 */
async function entryPaths(ctx: ServiceContext, index: PathIndex, links: readonly { collection: string, id: string }[], locale: string): Promise<Map<string, string>> {
  const out = await itemLinkPaths(ctx, index.templates, index.languages, links, locale)
  for (const link of links) {
    const path = link.collection === PAGES ? pathIn(index, link.id, locale) : undefined
    if (path) out.set(link.id, path)
  }
  return out
}

/** The public path of every entry linked from `values` (navigation, footer, a page's tree), by the entry's id. */
export async function linksIn(ctx: ServiceContext, index: PathIndex, values: unknown[], locale: string): Promise<Record<string, string>> {
  return Object.fromEntries(await entryPaths(ctx, index, values.flatMap(value => findEntryLinks(value)), locale))
}

// ─── the site data ───────────────────────────────────────────────────────────────────────────────

/**
 * The website's part of the site data in a language (`read.site`): the theme with its web fonts, the published
 * navigation and footer, the paths of the pages they link to, and the client's CSS. The theme's web fonts: the address
 * of each file (the build copies them into the site), WOFF2 files only.
 *
 * The site build and every server island read it, so the navigation and footer and their links are kept in the module's
 * cache (decision 0007 point 3), each tagged with every collection it was read from: a save, publish, unpublish or
 * delete there, or a change of the site settings (`site`), clears them in every container. The links' key names the
 * entries linked and which of their collections are on, so it never outlives a change of the layout or a module switch.
 * The theme (one row) and its font files are read every time.
 */
export async function siteParts(ctx: ServiceContext, locale: string): Promise<Record<string, unknown>> {
  const languages = languagesOf(await readSiteSettings(ctx.db))
  const other = locale === languages.default ? undefined : locale
  const cache = moduleCache(ctx)
  const [{ theme, fontFaces }, layout] = await Promise.all([
    themeWithFonts(ctx),
    cache.wrap(`site-layout:${locale}`, async () => {
      const [navigation, footer] = await Promise.all([getPublishedLayout(ctx, 'navigation', other), getPublishedLayout(ctx, 'footer', other)])
      return { navigation, footer }
    }, { tags: ['site', `collection:${NAVIGATION}`, `collection:${FOOTER}`] })
  ])
  return { theme, fontFaces, ...layout, links: await layoutLinks(ctx, cache, languages, [layout.navigation, layout.footer], locale) }
}

/** The theme with its web fonts' faces (the WOFF2 files in the media library). */
async function themeWithFonts(ctx: ServiceContext) {
  const theme = await readPublishedTheme(ctx.db)
  const files = theme.webFonts.length ? await getPublicMediaById(ctx, theme.webFonts.map(font => font.mediaId)) : {}
  const fontFaces = theme.webFonts.flatMap((font) => {
    const file = files[font.mediaId]
    return file && file.mime === 'font/woff2' ? [{ family: font.family, url: file.url, weight: font.weight, style: font.style }] : []
  })
  return { theme, fontFaces }
}

/**
 * The theme as CSS variables, with the web fonts: the Astro site's `/theme.css`, and SHADE's own link page (the
 * manifest's `links.theme`, decision 0002 point 21.8), so a signed link's page looks like the site.
 */
export async function themeStyles(ctx: ServiceContext): Promise<string> {
  const { theme, fontFaces } = await themeWithFonts(ctx)
  return fontFacesCss(fontFaces) + themeToCss(theme)
}

/** At most this many other collections linked from the layout are cached as tags (a value takes 20; two are fixed). */
const MAX_LINKED_COLLECTIONS = 18

/**
 * The public paths of the entries the layout links to (`linksIn`), cached by the entries linked, tagged with the pages
 * (their paths and the item templates), each linked collection and the site settings (the languages).
 */
async function layoutLinks(ctx: ServiceContext, cache: ModuleCache, languages: PublishedLanguages, values: unknown[], locale: string): Promise<Record<string, string>> {
  const links = values.flatMap(value => findEntryLinks(value))
  const collections = [...new Set(links.map(link => link.collection))].sort()
  const others = collections.filter(collection => collection !== PAGES)
  const read = async () => linksIn(ctx, await pathIndex(ctx.db, languages), values, locale)
  if (others.length > MAX_LINKED_COLLECTIONS) return read()
  const linked = links.map(link => `${link.collection}:${link.id}`).sort().join(',')
  const on = collections.filter(collection => isAvailable(collection)).join(',')
  const key = createHash('sha256').update(`${linked}|${on}`).digest('hex')
  return cache.wrap(`site-links:${locale}:${key}`, read, { tags: ['site', `collection:${PAGES}`, ...others.map(collection => `collection:${collection}` as const)] })
}

/**
 * The default header and footer in a language, for a frontend's own pages that are no page of the site (an account
 * page, the not-found page's shell): as a published page carries them (`PublishedPart`), with their components, media
 * and links.
 */
export async function getPublicLayout(ctx: ServiceContext, locale?: string) {
  const languages = languagesOf(await readSiteSettings(ctx.db))
  const code = publicLocale(languages, locale)
  const other = code === languages.default ? undefined : code
  const header = await partFor(ctx, 'header', null, other)
  const footer = await partFor(ctx, 'footer', null, other)
  const trees = [...(header ? [header.tree] : []), ...(footer ? [footer.tree] : [])]
  const components = await componentsForTrees(ctx.db, trees)
  const media = await getPublicMediaById(ctx, [...trees.flatMap(one => findMediaReferences(one).map(ref => ref.mediaId)), ...componentMedia(components)], other)
  return { locale: code, header, footer, components, media, links: await linksIn(ctx, await pathIndex(ctx.db, languages), trees, code) }
}

/** The theme as CSS variables, with the web fonts, as the Astro site uses it (decision 0016). */
export async function themeCss(ctx: ServiceContext): Promise<Response> {
  assertCan(ctx.actor, 'content.read')
  return new Response(await themeStyles(ctx), { headers: { 'content-type': 'text/css; charset=utf-8' } })
}

/** The site's styles as the last publish compiled them (decision 0015): empty until a page is published. */
export async function stylesCss(ctx: ServiceContext): Promise<Response> {
  assertCan(ctx.actor, 'content.read')
  return new Response(await compiledStylesCss(ctx.db), { headers: { 'content-type': 'text/css; charset=utf-8' } })
}

// ─── pages ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Every public address in every public language (core's paths registry: the website's pages and item pages, and any
 * other module's), for the site's paths and the sitemap. Permission `content.read`.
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

type PageItem = ReturnType<typeof asItem>

/** A page's slug and path. An item page stands at its template's address, in the language. */
function pageAddress(index: PathIndex, pageId: string, locale: string, data: Data, entry: PublishedEntry | undefined): { slug: string, path: string } {
  const slug = entry ? `${(index.templates.get(entry.collection)?.bases[locale]) ?? ''}/${String(entry.data[getCollection(entry.collection)?.slugField ?? ''] ?? '')}` : (data.slug as string | null) ?? ''
  const path = entry ? pathOf(index.languages, locale, slug) : pathIn(index, pageId, locale) ?? pathOf(index.languages, locale, slug)
  return { slug, path }
}

/**
 * Its header and footer (the site's header and footer as trees): its own pick, else the defaults; none on the canvas,
 * where the editor shows the page alone. Their components, media and links are the page's.
 */
async function pageParts(ctx: ServiceContext, data: Data, other: string | undefined, canvas: boolean) {
  const header = canvas ? null : await partFor(ctx, 'header', data.layout as never, other)
  const footer = canvas ? null : await partFor(ctx, 'footer', data.layout as never, other)
  return { header, footer }
}

/** The media the trees, the components and the social image use (an item page's own come first). */
async function pageMedia(ctx: ServiceContext, item: PageItem | undefined, trees: readonly NodeTree[], components: Awaited<ReturnType<typeof componentsForTrees>>, imageId: string | null, other: string | undefined): Promise<PublishedPage['media']> {
  return {
    ...item?.media,
    ...await getPublicMediaById(ctx, [...trees.flatMap(one => findMediaReferences(one).map(ref => ref.mediaId)), ...componentMedia(components), ...(imageId ? [imageId] : [])], other)
  }
}

/** The page's tree and its header's and footer's, the trees whose components, media and links the page carries. */
const treesOf = (tree: NodeTree, header: { tree: NodeTree } | null, footer: { tree: NodeTree } | null): NodeTree[] => [tree, ...(header ? [header.tree] : []), ...(footer ? [footer.tree] : [])]

/** The page's address in every visible language that has one. */
async function pageAlternates(ctx: ServiceContext, index: PathIndex, pageId: string, entry: PublishedEntry | undefined): Promise<Record<string, string>> {
  const alternates: Record<string, string> = {}
  for (const code of [index.languages.default, ...index.languages.visible]) {
    const other = entry ? await itemPathIn(ctx, index, entry, code) : pathIn(index, pageId, code)
    if (other) alternates[code] = other
  }
  return alternates
}

/** When the page was published and last changed. A draft in preview has no publication yet: its version's time stands in. Item pages: the item's. */
function pageDates(index: PathIndex, pageId: string, entry: PublishedEntry | undefined, preview: boolean, versionCreatedAt: string): { publishedAt: string, updatedAt: string } {
  const published = index.pages.get(pageId)
  return {
    publishedAt: entry && !preview ? entry.publishedAt : published ? toIso(published.publishedAt) : versionCreatedAt,
    updatedAt: entry && !preview ? entry.updatedAt : published ? toIso(published.updatedAt) : versionCreatedAt
  }
}

/** The page's structured data (WS3): the presets of a page's own, from its own fields; item pages have none. */
function pageStructuredData(settings: SiteSettings, index: PathIndex, data: Data, locale: string, address: { slug: string, path: string }, text: { title: string, seoTitle: string | null | undefined, description: string, siteName: string }, imageUrl: string | null, dates: { publishedAt: string, updatedAt: string }): ReturnType<typeof structuredDataOf> {
  return structuredDataOf({
    group: data.structuredData as never,
    locale,
    siteUrl: settings.siteUrl,
    siteName: text.siteName,
    path: address.path,
    title: text.seoTitle || text.title,
    description: text.description,
    imageUrl,
    publishedAt: dates.publishedAt,
    updatedAt: dates.updatedAt,
    crumbs: breadcrumbsOf(index, locale, address.slug, text.title, address.path, text.siteName)
  })
}

/** The seo of a page as the site reads it: the template of its language, the image, the search engines' flags, the structured data. */
function pageSeo(settings: SiteSettings, locale: string, page: { seo: Seo, title: string, description: string, path: string, preview: boolean, image: PublishedPage['seo']['image'], structuredData: ReturnType<typeof structuredDataOf> }): PublishedPage['seo'] {
  return {
    // The page's language's template and description, else the default language's (known issue 3.7).
    title: settingsIn(settings, locale).titleTemplate.replace('%s', page.seo.title || page.title),
    description: page.description,
    image: page.image,
    noindex: page.preview || !!page.seo.noindex,
    canonical: page.seo.canonical || `${settings.siteUrl}${page.path === '/' ? '' : page.path}`,
    ...(page.structuredData.length ? { structuredData: page.structuredData } : {})
  }
}

/** Its interactions: as its last publish kept them, a preview's from the draft, the canvas's none (the editor plays them there). */
async function pageInteractions(ctx: ServiceContext, pageId: string, tree: NodeTree, preview: boolean, canvas: boolean): Promise<PublishedPage['interactions']> {
  return canvas ? null : preview ? await interactionsOfPage(ctx.db, pageId, tree) : await publishedInteractions(ctx.db, pageId)
}

/**
 * What the tree's bindings read as `entry`: the page's own fields, or on an item page the item it is
 * built for, as an Each reads one (decision website:0001).
 */
function pageEntry(item: PageItem | undefined, data: Data, path: string): PublishedPage['entry'] {
  return item ? sourceItemValue({ id: item.id, data: bindableValues(getCollection(item.collection)?.fields ?? [], item.data), path }) : bindableValues(pages.fields, data)
}

/**
 * The shared resolution of `getPublicPage` and `getPreviewPage`: a page version in a language, with SEO defaults
 * applied, its media inlined and its page links as paths.
 */
async function resolvePage(ctx: ServiceContext, settings: SiteSettings, index: PathIndex, pageId: string, versionId: string, locale: string, preview: boolean, entry?: PublishedEntry, canvas = false): Promise<PublishedPage> {
  const version = await getEntryVersion(ctx, PAGES, pageId, versionId, locale === index.languages.default ? {} : { locale })
  const data: Data = version.data
  // An item page: its SEO comes from the item, which the page carries for the bindings editor plan C4 brings.
  const item = entry ? asItem(entry) : undefined
  // Built from elements (editor plan C3): the tree as saved; the block view (`content`) is empty.
  const tree = asNodeTree(data.content)
  const seo = (item ? itemSeo(entry!) : data.seo ?? {}) as Seo
  const address = pageAddress(index, pageId, locale, data, entry)
  const { slug, path } = address
  const imageId = seo.image?.mediaId ?? settings.defaultSeo.image?.mediaId ?? null
  const other = locale === index.languages.default ? undefined : locale
  const { header, footer } = await pageParts(ctx, data, other, canvas)
  const trees = treesOf(tree, header, footer)
  // The library components the trees use (editor plan C5); on the canvas, the whole library, as any may be added.
  const components = await componentsForTrees(ctx.db, trees, canvas)
  const media = await pageMedia(ctx, item, trees, components, imageId, other)
  const alternates = await pageAlternates(ctx, index, pageId, entry)
  const title = entry ? itemTitle(entry) : (data.title as string | null) ?? ''
  const dates = pageDates(index, pageId, entry, preview, version.createdAt)
  const description = seo.description || settingsIn(settings, locale).description
  const siteName = settingsIn(settings, locale).siteName
  // Without an image of its own or the site's default, a published page is shared with its title drawn on the theme.
  const image = (imageId ? media[imageId] : undefined)
    ?? (preview ? null : await generatedImage(ctx, settings, locale, { page: pageId, ...(entry ? { item: entry.id } : {}) }, seo.title || title))
  const structuredData = item ? [] : pageStructuredData(settings, index, data, locale, address, { title, seoTitle: seo.title, description, siteName }, image?.url ?? null, dates)
  return {
    id: pageId,
    locale,
    slug,
    path,
    alternates,
    title,
    seo: pageSeo(settings, locale, { seo, title, description, path, preview, image, structuredData }),
    tree,
    localStyles: await localStyledNodes(ctx.db, pageId, tree, preview),
    interactions: await pageInteractions(ctx, pageId, tree, preview, canvas),
    entry: pageEntry(item, data, path),
    components,
    ...(canvas ? {} : { header, footer }),
    media,
    links: { ...item?.links, ...await linksIn(ctx, index, trees, locale) },
    ...(item ? { item } : {}),
    publishedAt: dates.publishedAt,
    updatedAt: dates.updatedAt
  }
}

// ─── the generated social image ──────────────────────────────────────────────────────────────────

/** Whose generated social image: a page by its id, an item page by its template's id and the item's. */
export interface SocialImageSource { page: string, item?: string }

/**
 * A published page's social image when it has neither its own nor the site's default: its title (its SEO title, else
 * its title) drawn on the theme (server/social-image.ts), at the module's public route
 * (`/api/v1/account/website/social-image/<locale>/<page>[/<item>]/<key>`), whose last part is the image's key, so the
 * address changes with what it shows. Null when the theme has no web font to draw it in, or SHADE's own address is
 * not set (`SHADE_API_URL`).
 */
async function generatedImage(ctx: ServiceContext, settings: SiteSettings, locale: string, source: SocialImageSource, title: string): Promise<NonNullable<PublishedPage['seo']['image']> | null> {
  const input = socialImageInput(await readPublishedTheme(ctx.db), title, settingsIn(settings, locale).siteName)
  if (!input) return null
  const key = socialImageKey(input)
  const url = accountApiUrl(ctx, 'website', ['social-image', locale, source.page, ...(source.item ? [source.item] : []), key].join('/'))
  return url ? { id: `social-image-${key}`, url, mime: 'image/png', width: SOCIAL_IMAGE_WIDTH, height: SOCIAL_IMAGE_HEIGHT, alt: input.title, focal: null, variants: [] } : null
}

/** The title and image a page is shared with, published in a language: a page's own, or an item page's from its item. NOT_FOUND when it isn't public there. */
async function sharedSeo(ctx: ServiceContext, index: PathIndex, locale: string, source: SocialImageSource): Promise<{ title: string, image: string | null }> {
  const options = locale === index.languages.default ? {} : { locale }
  if (source.item) {
    const template = [...index.templates.values()].find(candidate => candidate.pageId === source.page)
    if (!template) throw notFound('Page not found')
    const entry = await getPublicEntry(ctx, template.collection, source.item, options)
    if (!itemSlug(template, entry, locale)) throw notFound('Page not found')
    const seo = itemSeo(entry)
    return { title: seo.title ?? '', image: seo.image?.mediaId ?? null }
  }
  const published = index.pages.get(source.page)
  if (!published || !pathIn(index, source.page, locale)) throw notFound('Page not found')
  const data: Data = (await getEntryVersion(ctx, PAGES, source.page, published.versionId, options)).data
  const seo = (data.seo ?? {}) as Seo
  return { title: seo.title || ((data.title as string | null) ?? ''), image: seo.image?.mediaId ?? null }
}

/**
 * The generated social image of a published page in a language, as PNG (`generatedImage`'s address): drawn as the page
 * is now, whatever key the address names, and kept in memory by its key (`socialImagePng`). NOT_FOUND for a page that
 * isn't public there, one with an image of its own or the site's default, and a theme without a web font.
 */
export async function getSocialImage(ctx: ServiceContext, locale: string, source: SocialImageSource): Promise<Response> {
  assertCan(ctx.actor, 'content.read')
  const settings = await readSiteSettings(ctx.db)
  const languages = languagesOf(settings)
  const code = publicLocale(languages, locale)
  const { title, image } = await sharedSeo(ctx, await pathIndex(ctx.db, languages), code, source)
  const imageId = image ?? settings.defaultSeo.image?.mediaId ?? null
  if (imageId && (await getPublicMediaById(ctx, [imageId], code === languages.default ? undefined : code))[imageId]) throw notFound('The page has an image of its own')
  const input = socialImageInput(await readPublishedTheme(ctx.db), title, settingsIn(settings, code).siteName)
  if (!input) throw notFound('The theme has no web font to draw the image in')
  return new Response(new Blob([await socialImagePng(ctx, input) as Uint8Array<ArrayBuffer>]), { headers: { 'content-type': 'image/png' } })
}

// ─── preview ─────────────────────────────────────────────────────────────────────────────────────

/**
 * A draft for the site's /preview route.
 * - `readPreviewToken(ctx, token)`: a token this module signed, not expired; `null` → UNAUTHORIZED "Preview link
 *   expired" (another module's token included).
 * - The page version named in the token (NOT_FOUND when the page or version is gone), resolved like `getPublicPage`
 *   in the token's language (hidden languages too), with `seo.noindex` forced on.
 */
export async function getPreviewPage(ctx: ServiceContext, token: string, canvas = false): Promise<PublishedPage> {
  assertCan(ctx.actor, 'content.read')
  const payload = readPreviewToken(ctx, token)
  if (!payload) throw unauthorized('Preview link expired')
  const settings = await readSiteSettings(ctx.db)
  const languages = languagesOf(settings)
  // Preview may show a hidden language: add it to this index only.
  const locale = payload.locale ?? languages.default
  const withPreviewed = locale === languages.default || languages.visible.includes(locale) ? languages : { ...languages, visible: [...languages.visible, locale] }
  const index = await pathIndex(ctx.db, withPreviewed)
  // A component alone on the canvas (editor plan C5), on the page that hosts it.
  if (payload.subject.startsWith('component:')) return componentCanvas(ctx, settings, index, payload.subject.slice('component:'.length), payload.versionId, locale)
  // A header or footer alone on the canvas, on the page that hosts it.
  if (payload.subject.startsWith('part:')) return partCanvas(ctx, settings, index, payload.subject.slice('part:'.length), payload.versionId, locale)
  // An item template shows its newest published item (or none: bindings stay empty).
  const version = await getEntryVersion(ctx, PAGES, payload.subject, payload.versionId)
  const collection = typeof version.data.templateFor === 'string' ? version.data.templateFor : null
  if (collection) {
    const sample = await listPublicEntries(ctx, collection, { perPage: 1, page: 1, ...(locale === languages.default ? {} : { locale }) }).catch(() => null)
    const entry: PublishedEntry = sample?.items[0] ?? { id: payload.subject, collection, data: {}, media: {}, links: {}, publishedAt: version.createdAt, updatedAt: version.createdAt }
    return resolvePage(ctx, settings, index, payload.subject, payload.versionId, locale, true, entry, canvas)
  }
  return resolvePage(ctx, settings, index, payload.subject, payload.versionId, locale, true, undefined, canvas)
}

/**
 * What a component's properties show on the canvas, as the renderer reads them: its defaults (a text in the page's
 * language), and for a property without one a stand-in (a text says its name).
 */
function sampleProps(row: typeof websiteComponents.$inferSelect, locale: string, fallback: string): Record<string, unknown> {
  const labels = row.labels?.props ?? {}
  const textIn = (value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    const text = value as Record<string, unknown>
    return 'mediaId' in text || 'kind' in text || 'source' in text ? value : text[locale] ?? text[fallback] ?? ''
  }
  return Object.fromEntries(Object.entries(row.interface.props).map(([name, property]) => {
    if (Object.hasOwn(row.defaults, name)) return [name, property.type === 'text' || property.type === 'richtext' ? textIn(row.defaults[name]) : row.defaults[name]]
    switch (property.type) {
      case 'text': return [name, labels[name] ?? name]
      case 'number': return [name, 0]
      case 'toggle': return [name, false]
      case 'choice': return [name, property.choices?.[0] ?? '']
      default: return [name, null]
    }
  }))
}

/**
 * The canvas of a component alone (editor plan C5): the page that hosts it (its layout, its language) with the
 * component's own tree as the tree, its sample properties, the whole library, and the component's nodes with local
 * styles. NOT_FOUND for a component that is gone.
 */
async function componentCanvas(ctx: ServiceContext, settings: SiteSettings, index: PathIndex, name: string, versionId: string, locale: string): Promise<PublishedPage> {
  const [row] = await ctx.db.select().from(websiteComponents).where(eq(websiteComponents.name, name))
  if (!row) throw notFound('There is no such component')
  const [version] = await ctx.db.select({ pageId: websitePagesVersions.parentId }).from(websitePagesVersions).where(eq(websitePagesVersions.id, versionId))
  if (!version) throw notFound('Page not found')
  const host = await resolvePage(ctx, settings, index, version.pageId, versionId, locale, true, undefined, true)
  const styled = await ctx.db.select({ nodeId: websiteComponentStyles.nodeId }).from(websiteComponentStyles).where(eq(websiteComponentStyles.component, name))
  const media = await getPublicMediaById(ctx, findMediaReferences(row.tree).map(ref => ref.mediaId), locale === index.languages.default ? undefined : locale)
  return {
    ...host,
    tree: row.tree,
    component: { name, props: sampleProps(row, locale, index.languages.default) },
    localStyles: styled.map(style => style.nodeId).sort(),
    media: { ...host.media, ...media }
  }
}

/**
 * The canvas of a header or footer alone (the site's header and footer as trees): the page that hosts it with the
 * part's working copy as the tree, the whole library, and its nodes with local styles under its tree id (`part`).
 * NOT_FOUND for a part that is gone.
 */
async function partCanvas(ctx: ServiceContext, settings: SiteSettings, index: PathIndex, id: string, versionId: string, locale: string): Promise<PublishedPage> {
  const [row] = await ctx.db.select({ id: websiteParts.id, content: websiteParts.content }).from(websiteParts).where(eq(websiteParts.id, id))
  if (!row) throw notFound('There is no such header or footer')
  const [version] = await ctx.db.select({ pageId: websitePagesVersions.parentId }).from(websitePagesVersions).where(eq(websitePagesVersions.id, versionId))
  if (!version) throw notFound('Page not found')
  const host = await resolvePage(ctx, settings, index, version.pageId, versionId, locale, true, undefined, true)
  const tree = row.content ?? emptyTree()
  const media = await getPublicMediaById(ctx, findMediaReferences(tree).map(ref => ref.mediaId), locale === index.languages.default ? undefined : locale)
  return {
    ...host,
    tree,
    part: `${PART_TREE}${row.id}`,
    localStyles: await partStyledNodes(ctx.db, row.id, tree, true),
    media: { ...host.media, ...media },
    links: { ...host.links, ...await linksIn(ctx, index, [tree], locale) }
  }
}

/**
 * A draft for the site's edit route, the website editor's canvas (decision website:0002): the page as `getPreviewPage` gives it,
 * with its stored node tree (`tree`), which the edit route renders with `@shadestack/render` in edit mode (the editor
 * then sends its unsaved tree in its place). Same token rules as `getPreviewPage`.
 */
export async function getCanvasPage(ctx: ServiceContext, token: string): Promise<PublishedPage> {
  return getPreviewPage(ctx, token, true)
}

// The redirects' read model is with redirects.
export { listPublicRedirects }
// Item templates, for the routes that need them.
export { itemTemplates }
