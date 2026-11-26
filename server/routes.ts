import { assertCan, getEntry, Id, ListQuery, parseInput, type PluginRoute } from '@shadestack/plugin-sdk/server'
import * as z from 'zod'
import { PAGES, PARTS } from '../shared/collections.ts'
import { ReportBuildInput } from '../shared/builds.ts'
import { CreateRedirectInput, RedirectListQuery } from '../shared/redirects.ts'
import { accessibilityWarnings, checkDraftAccessibility } from './accessibility.ts'
import { seoWarnings } from './seo.ts'
import { createComponent, deleteComponent, getComponent, listComponents, listComponentUses, makeComponent, updateComponent } from './components.ts'
import { duplicatePage } from './duplicate.ts'
import { addStarter, listStarterPicks, listStarters } from './starters/index.ts'
import { editorData, sampleItems } from './data.ts'
import { listBuilds, reportBuild, rebuildNow } from './builds.ts'
import { listPages } from './pages.ts'
import { createStartingParts, makeDefaultPart } from './parts.ts'
import { createCanvasLink, createComponentCanvasLink, createPartCanvasLink, createPreviewLink, createThemePreviewLink } from './preview.ts'
import { createRedirect, deleteRedirect, listRedirects } from './redirects.ts'
import { getTreeInteractions, saveTreeInteractions } from './interactions.ts'
import { getStyles, saveStyles } from './styles.ts'
import { getTheme, updateTheme } from './theme.ts'
import { importGoogleFont } from './google-fonts.ts'
import { getSocialImage } from './read.ts'

/** The language of a preview: one of the site's (the service checks which), the default when left out. */
const PreviewInput = z.object({ versionId: Id.optional(), locale: z.string().max(10).optional() })
const CanvasInput = z.object({ locale: z.string().max(10).optional() })
/** A data source and its parameters as JSON, for its live values. */
const SampleQuery = z.object({
  source: z.string().max(100),
  parameters: z.string().max(4000).default('{}').transform((text, issue) => {
    try {
      return JSON.parse(text) as unknown
    } catch {
      issue.addIssue({ code: 'custom', message: 'Invalid JSON' })
      return z.NEVER
    }
  })
})

/**
 * Thin: parse, call the service, return. The editors' routes (`auth: 'session'`, the default) are served at
 * /api/plugins/website/*, with the editor's own rights; the site builder's report (`auth: 'token'`) there too, with
 * its build token. The public routes (the generated social image) at /api/v1/account/website/*. The site's read
 * models are the read API's (`read` in the manifest, server/read.ts).
 */
export const routes: PluginRoute[] = [
  // ─── the theme (decision 0015) and the site's styles (decision 0015) ───
  { method: 'GET', path: '/theme', handler: ctx => getTheme(ctx) },
  { method: 'PUT', path: '/theme', handler: (ctx, request) => updateTheme(ctx, request.body) },
  // `{ token, url, expiresAt }`: the home page on the site's /preview, for the theme screen's live preview.
  { method: 'POST', path: '/theme/preview', handler: ctx => createThemePreviewLink(ctx) },
  // `{ family, italic }` → `{ fonts }`: a Google Fonts family's files in the media library, as web fonts for the draft.
  { method: 'POST', path: '/theme/google-fonts', handler: (ctx, request) => importGoogleFont(ctx, request.body) },
  { method: 'GET', path: '/styles', handler: ctx => getStyles(ctx) },
  { method: 'PUT', path: '/styles', handler: (ctx, request) => saveStyles(ctx, request.body) },
  // A tree's interactions (editor plan C7): a page's by its id, a component's as `component-<name>`; PUT takes
  // `{ interactions, tree? }`, the editor's draft tree to check them against.
  { method: 'GET', path: '/interactions/:tree', handler: (ctx, request) => getTreeInteractions(ctx, request.params.tree ?? '') },
  { method: 'PUT', path: '/interactions/:tree', handler: (ctx, request) => saveTreeInteractions(ctx, request.params.tree ?? '', request.body) },

  // ─── previews (decision 0013) ───
  {
    method: 'POST',
    path: '/pages/:id/preview',
    handler: (ctx, request) => {
      const { versionId, locale } = parseInput(PreviewInput, request.body ?? {})
      return createPreviewLink(ctx, request.params.id ?? '', versionId, locale)
    }
  },
  // `{ token, url, expiresAt }`: the page on the site's edit route, for the website editor's canvas (decision 0021).
  { method: 'POST', path: '/pages/:id/canvas', handler: (ctx, request) => createCanvasLink(ctx, request.params.id ?? '', parseInput(CanvasInput, request.body ?? {}).locale) },

  // `{ title?, slug? }` → the copy of a page, a new draft (WS1).
  { method: 'POST', path: '/pages/:id/duplicate', handler: (ctx, request) => duplicatePage(ctx, request.params.id ?? '', request.body ?? {}) },

  // ─── pages: the dashboard's overview, a page's accessibility warnings (decision 0016) ───
  {
    method: 'GET',
    path: '/pages/overview',
    handler: async (ctx) => {
      const recent = await listPages(ctx, { perPage: 50 })
      return { pending: recent.items.filter(page => page.hasUnpublishedChanges).slice(0, 5), recent: recent.items.slice(0, 8) }
    }
  },
  {
    method: 'GET',
    path: '/pages/:id/accessibility',
    handler: async (ctx, request) => {
      assertCan(ctx.actor, 'collections.website-pages.read')
      const page = await getEntry(ctx, PAGES, request.params.id ?? '')
      return accessibilityWarnings(ctx.db, page.id)
    }
  },
  // The search engine lint on the page's saved fields, beside the accessibility check: warnings, nothing stored.
  { method: 'GET', path: '/pages/:id/seo', handler: async (ctx, request) => ({ warnings: await seoWarnings(ctx, request.params.id ?? '') }) },
  // The check on the editor's draft (editor plan C8): `{ tree }`, nothing stored; its issues name their elements.
  {
    method: 'POST',
    path: '/pages/:id/accessibility/check',
    handler: (ctx, request) => {
      assertCan(ctx.actor, 'collections.website-pages.read')
      return checkDraftAccessibility(ctx, request.params.id ?? '', (request.body as { tree?: unknown } | null)?.tree)
    }
  },
  // The same for a header's or footer's draft, checked alone as its publish checks it.
  {
    method: 'POST',
    path: '/parts/:id/accessibility/check',
    handler: (ctx, request) => {
      assertCan(ctx.actor, `collections.${PARTS}.read`)
      return checkDraftAccessibility(ctx, request.params.id ?? '', (request.body as { tree?: unknown } | null)?.tree, PARTS)
    }
  },

  // ─── the editor's data (editor plan C4): what bindings read, the sources, a few live items ───
  { method: 'GET', path: '/data', handler: ctx => editorData(ctx) },
  {
    method: 'GET',
    path: '/data/items',
    handler: (ctx, request) => {
      const { source, parameters } = parseInput(SampleQuery, request.query)
      return sampleItems(ctx, source, parameters)
    }
  },

  // ─── the component library (editor plan C5) ───
  { method: 'GET', path: '/components', handler: ctx => listComponents(ctx) },
  // The starter components (C5b), before `:name`: a starter is not a component until it is added.
  { method: 'GET', path: '/components/starters', handler: (ctx, request) => listStarters(ctx, String(request.query.locale ?? 'en')) },
  // What a starter with a pick (SHADE decision 0053 point 4) is added for: its giver's data source's items.
  { method: 'GET', path: '/components/starters/:name/pick', handler: (ctx, request) => listStarterPicks(ctx, request.params.name ?? '') },
  { method: 'POST', path: '/components/starters/:name', handler: (ctx, request) => addStarter(ctx, request.params.name ?? '', request.body) },
  { method: 'GET', path: '/components/:name', handler: (ctx, request) => getComponent(ctx, request.params.name ?? '') },
  { method: 'GET', path: '/components/:name/uses', handler: (ctx, request) => listComponentUses(ctx, request.params.name ?? '') },
  { method: 'POST', path: '/components/:name', handler: (ctx, request) => createComponent(ctx, request.params.name ?? '', request.body) },
  { method: 'PUT', path: '/components/:name', handler: (ctx, request) => updateComponent(ctx, request.params.name ?? '', request.body) },
  { method: 'DELETE', path: '/components/:name', handler: async (ctx, request) => (await deleteComponent(ctx, request.params.name ?? ''), null) },
  // `{ token, url, expiresAt }`: the component alone on the site's edit route, for the editor's canvas.
  // `{ label, tree, nodeIds }` → `{ tree, instanceId, moved }`: nodes of the editor's draft become this component (WS1).
  { method: 'POST', path: '/components/:name/make', handler: (ctx, request) => makeComponent(ctx, request.params.name ?? '', request.body) },
  { method: 'POST', path: '/components/:name/canvas', handler: (ctx, request) => createComponentCanvasLink(ctx, request.params.name ?? '') },

  // ─── headers and footers (the site's header and footer as trees) ───
  // `{ token, url, expiresAt }`: the header or footer alone on the site's edit route, for the editor's canvas.
  { method: 'POST', path: '/parts/:id/canvas', handler: (ctx, request) => createPartCanvasLink(ctx, request.params.id ?? '') },
  // `{ created }`: the starting header and footer, published as the defaults, while the site has none.
  { method: 'POST', path: '/parts/start', handler: ctx => createStartingParts(ctx) },
  // Makes it the default header or footer, in place of the one there was.
  { method: 'POST', path: '/parts/:id/default', handler: async (ctx, request) => (await makeDefaultPart(ctx, request.params.id ?? ''), null) },

  // ─── the generated social image of a page without one (server/read.ts, `getSocialImage`) ───
  // Public: social platforms fetch it from the page's `og:image`, other sites may show it. Its last part is the image's
  // key, so a changed image has a new address and the old one may be kept a day.
  ...(['/social-image/:locale/:page/:key', '/social-image/:locale/:page/:item/:key'].map((path): PluginRoute => ({
    method: 'GET',
    path,
    auth: 'public',
    crossOrigin: true,
    rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' },
    cache: { maxAgeSeconds: 86_400 },
    handler: (ctx, request) => getSocialImage(ctx, request.params.locale ?? '', { page: request.params.page ?? '', ...(request.params.item ? { item: request.params.item } : {}) })
  }))),

  // ─── redirects (decision 0013) ───
  { method: 'GET', path: '/redirects', handler: (ctx, request) => listRedirects(ctx, parseInput(RedirectListQuery, request.query)) },
  { method: 'POST', path: '/redirects', handler: (ctx, request) => createRedirect(ctx, parseInput(CreateRedirectInput, request.body)) },
  { method: 'DELETE', path: '/redirects/:id', handler: async (ctx, request) => (await deleteRedirect(ctx, request.params.id ?? ''), null) },

  // ─── the site's builds ───
  { method: 'GET', path: '/builds', handler: (ctx, request) => listBuilds(ctx, parseInput(ListQuery, request.query)) },
  { method: 'POST', path: '/builds', handler: async ctx => (await rebuildNow(ctx), null) },
  {
    // The site builder reports how a build went, with the site's build token (decision 0013).
    method: 'POST',
    path: '/builds/report',
    auth: 'token',
    rateLimit: { limit: 30, windowMs: 60_000, key: 'token' },
    handler: (ctx, request) => reportBuild(ctx, parseInput(ReportBuildInput, request.body))
  }
]
