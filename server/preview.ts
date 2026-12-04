import { and, desc, eq } from 'drizzle-orm'
import { assertCan, conflict, createPreviewToken, getEntry, getEntryVersion, notFound, notInTrash, readPreviewToken, readSiteSettings, validation, type PreviewLink, type ServiceContext } from '@shadestack/module-sdk/server'
import { PAGES, PARTS, THEME } from '../shared/collections.ts'
import { websitePages } from './collections.generated.sql.ts'
import { websiteComponents } from './website.sql.ts'
import { siteAddresses } from './settings.ts'

/*
 * Preview links (decision website:0001): a page version on the site's preview server, `<Preview address>/preview?token=…`,
 * with a token this module signs through core (`createPreviewToken`) and only this module reads back (the read API's
 * `/preview`). The Preview address is the module's setting; without one there is no live preview.
 */

/**
 * A preview link for a page's "Preview".
 * - Permission: `content.read` and `collections.website-pages.read`: the link shows the page's draft. NOT_FOUND for an
 *   unknown page or a version of another page.
 * - Version: `versionId`, or the page's latest version (VALIDATION "Save a draft first" when none).
 * - `locale`: one of the site's languages (VALIDATION otherwise); the default when missing.
 * - CONFLICT without a Preview address. No audit entry.
 */
export async function createPreviewLink(ctx: ServiceContext, pageId: string, versionId: string | undefined, locale?: string): Promise<PreviewLink> {
  assertCan(ctx.actor, 'content.read')
  assertCan(ctx.actor, 'collections.website-pages.read')
  const { previewUrl } = await siteAddresses(ctx)
  if (!previewUrl) throw conflict('There is no Preview address: set it in the website plugin\'s settings to see a live preview')
  const settings = await readSiteSettings(ctx.db)
  if (locale && locale !== settings.languages.default && !settings.languages.others.some(other => other.code === locale)) {
    throw validation('Invalid input', [{ path: 'locale', message: `"${locale}" is not one of the site's languages` }])
  }
  const page = await getEntry(ctx, PAGES, pageId)
  const version = versionId ?? page.meta.latestVersionId
  if (!version) throw validation('Save a draft first', [])
  // Throws NOT_FOUND for a version of another page.
  await getEntryVersion(ctx, PAGES, page.id, version)
  const { token, expiresAt } = createPreviewToken(ctx, { subject: page.id, versionId: version, ...(locale && locale !== settings.languages.default ? { locale } : {}) })
  return { token, url: `${previewUrl}/preview?token=${encodeURIComponent(token)}`, expiresAt: expiresAt.toISOString() }
}

/**
 * A link to a page's draft on the site's edit route, for the website editor's canvas (decision website:0002):
 * `<Preview address>/preview/canvas?token=…`, the token as `createPreviewLink`'s (the page's latest version, so a page
 * that was never saved has none). The canvas renders whatever draft the editor sends it with this token; the token
 * says which page and language it is for.
 */
export async function createCanvasLink(ctx: ServiceContext, pageId: string, locale?: string): Promise<PreviewLink> {
  const link = await createPreviewLink(ctx, pageId, undefined, locale)
  return { ...link, url: link.url.replace('/preview?token=', '/preview/canvas?token=') }
}

/**
 * A link to a component alone on the site's edit route, for the editor's canvas (editor plan C5): the canvas link of
 * a page that hosts it (the home page, else the page changed last: its layout and styles around the component), with
 * the component as the token's subject (`component:<name>`). Permissions `website.components.read` and the page's.
 * NOT_FOUND for a component that doesn't exist, or a site without pages.
 */
export async function createComponentCanvasLink(ctx: ServiceContext, name: string): Promise<PreviewLink> {
  assertCan(ctx.actor, 'website.components.read')
  const [component] = await ctx.db.select({ name: websiteComponents.name }).from(websiteComponents).where(eq(websiteComponents.name, name))
  if (!component) throw notFound('There is no such component')
  const link = await hostedCanvasLink(ctx, `component:${name}`)
  if (!link) throw notFound('Create a page first: a component is shown on one')
  return link
}

/**
 * A link to a header or footer alone on the site's edit route, for the editor's canvas (the site's header and footer
 * as trees): as `createComponentCanvasLink`, with the part as the token's subject (`part:<id>`). Permissions
 * `collections.website-parts.read` and the page's. NOT_FOUND for a part that doesn't exist, or a site without pages.
 */
export async function createPartCanvasLink(ctx: ServiceContext, id: string): Promise<PreviewLink> {
  // Checks the permission, and throws NOT_FOUND for a part that doesn't exist.
  const part = await getEntry(ctx, PARTS, id)
  const link = await hostedCanvasLink(ctx, `part:${part.id}`)
  if (!link) throw notFound('Create a page first: a header or footer is shown on one')
  return link
}

/**
 * The canvas link of the page that hosts `subject` (the home page, else the page changed last), with it as the token's
 * subject; null on a site without pages.
 */
async function hostedCanvasLink(ctx: ServiceContext, subject: string): Promise<PreviewLink | null> {
  const [home] = await ctx.db.select({ id: websitePages.id }).from(websitePages).where(and(eq(websitePages.slug, ''), notInTrash(PAGES, websitePages.id))).limit(1)
  const [host] = home ? [home] : await ctx.db.select({ id: websitePages.id }).from(websitePages).where(notInTrash(PAGES, websitePages.id)).orderBy(desc(websitePages.updatedAt)).limit(1)
  if (!host) return null
  const link = await createPreviewLink(ctx, host.id, undefined)
  const { token, expiresAt } = createPreviewToken(ctx, { subject, versionId: readPreviewToken(ctx, link.token)!.versionId })
  return { token, url: link.url.replace(/\/preview\?token=.*$/, `/preview/canvas?token=${encodeURIComponent(token)}`), expiresAt: expiresAt.toISOString() }
}

/**
 * A canvas link for the theme screen (decision website:0002): the home page (or else the most recently changed page) on the
 * site's edit route, in the default language, with its id, so the screen sends the canvas its tree and the unsaved
 * theme as styles. Permissions `collections.website-theme.read`, `content.read`, `collections.website-pages.read`.
 * NOT_FOUND when the site has no pages yet.
 */
export async function createThemePreviewLink(ctx: ServiceContext): Promise<PreviewLink & { pageId: string }> {
  assertCan(ctx.actor, `collections.${THEME}.read`)
  assertCan(ctx.actor, 'content.read')
  const [home] = await ctx.db.select({ id: websitePages.id }).from(websitePages).where(and(eq(websitePages.slug, ''), notInTrash(PAGES, websitePages.id))).limit(1)
  const [latest] = home ? [home] : await ctx.db.select({ id: websitePages.id }).from(websitePages).where(notInTrash(PAGES, websitePages.id)).orderBy(desc(websitePages.updatedAt)).limit(1)
  if (!latest) throw notFound('Create a page first to preview the theme')
  return { ...await createCanvasLink(ctx, latest.id), pageId: latest.id }
}

/** The Preview address's origin, for the admin's Content-Security-Policy (the manifest's `adminFrames`). */
export async function previewOrigins(ctx: ServiceContext): Promise<string[]> {
  const { previewUrl } = await siteAddresses(ctx)
  const url = previewUrl ? URL.parse(previewUrl) : null
  return url ? [url.origin] : []
}
