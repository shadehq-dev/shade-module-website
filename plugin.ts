import { definePlugin, type PublishCheck, type SaveCheck } from '@shadestack/plugin-sdk/server'
import * as z from 'zod'
import { WEBSITE_ACTIONS } from './shared/actions'
import { FOOTER, NAVIGATION, PAGES, PARTS, POSTS, websiteCollections } from './shared/collections'
import { createStartingParts, pageLayoutSaveCheck, partSaveCheck } from './server/parts'
import { ContributedStarters } from './shared/starters'
import { accessibilityPrecheck, accessibilityPublishCheck, partAccessibilityPrecheck, partAccessibilityPublishCheck } from './server/accessibility'
import { componentLookup } from './server/components'
import { interactionsPublishCheck, interactionsSaveCheck, pageInteractionLookup, partInteractionLookup, partInteractionsPublishCheck, partInteractionsSaveCheck } from './server/interactions'
import { collectionTables } from './server/collections.generated.sql'
import { siteRebuild } from './server/builds'
import { websiteTools } from './server/mcp'
import { pageSaveCheck, templatePublishCheck } from './server/pages'
import { itemAddresses, itemPaths, pageAddresses } from './server/paths'
import { previewOrigins } from './server/preview'
import { getCanvasPage, getPreviewPage, getPublicLayout, getPublicPage, listPublicPages, listPublicRedirects, siteParts, stylesCss, themeCss } from './server/read'
import { followMoves, followPluginSwitch } from './server/redirects'
import { routes } from './server/routes'
import { LAYOUT_SOURCES } from './server/layout-sources'
import { compileStylesPublishCheck, localStylesSaveCheck } from './server/styles'
import { themeMediaUses } from './server/theme'
import { websiteTables } from './server/website.sql'

export * from './shared/actions'
export * from './shared/collections'

/** Checks run one after another; every issue is listed. */
const allSaveChecks = (...checks: SaveCheck[]): SaveCheck => async (tx, entry, ctx) => (await Promise.all(checks.map(check => check(tx, entry, ctx)))).flat()
const allPublishChecks = (...checks: PublishCheck[]): PublishCheck => async (tx, entry, ctx) => {
  const issues: { path: string, message: string }[] = []
  // One at a time, each only for a page that passes those before it.
  for (const check of checks) {
    issues.push(...await check(tx, entry, ctx))
    if (issues.length) break
  }
  return issues
}

const BySlug = z.object({ slug: z.string().max(500).default(''), locale: z.string().max(10).optional() })
const PreviewQuery = z.object({ token: z.string().min(1).max(2000) })
const LayoutQuery = z.object({ locale: z.string().max(10).optional() })

/**
 * Website editing as an official plugin (decision 0013): pages, navigation, footer and posts as its collections, the
 * theme, the site's styles, redirects, item templates and item pages (decision 0013), previews and the site's builds.
 * Its part of the read API serves the site under the plugin's prefix, where SHADE's site and the framework packages
 * read it (`/api/v1/content/website/pages` …). Install it for clients with a site; an instance without one has none of it.
 */
export default definePlugin({
  name: 'website',
  version: '0.1.0',
  shade: '^0.1.0',
  description: 'Pages, navigation, footer, posts, the theme, redirects, previews and the site\'s builds.',
  // What it may do (SHADE decision 0008): its admin and token routes, serving its read models and the site data
  // (content), taking part in every rebuild, calling the build hook its admin sets (network, from the buildHookUrl
  // setting), framing the Preview address in the admin (allowedSources), and its places in the admin.
  capabilities: {
    http: {},
    content: {},
    rebuild: {},
    network: { hosts: [], fromSettings: ['buildHookUrl'] },
    allowedSources: {},
    adminPlaces: {}
  },

  // What other plugins may give the editor (SHADE decision 0009): starter components, added to the library when an admin
  // chooses (the booking form, the cart). Only while they and this plugin are on; never a requirement either way.
  accepts: { starters: ContributedStarters },

  // What the plugin's own reader reads for the read API (decision 0008): its collections, drafts included for previews
  // (signed preview tokens only), the published site (other plugins' public collections' published entries, for their
  // item pages) and media.
  uses: [
    'content.read',
    'media.read',
    'collections.website-pages.read',
    'collections.website-navigation.read',
    'collections.website-footer.read',
    'collections.website-posts.read',
    'collections.website-parts.read'
  ],

  settings: {
    fields: [
      { kind: 'url', name: 'previewUrl', label: 'website.settings.previewUrl', help: 'website.settings.previewUrlHelp' },
      { kind: 'text', name: 'buildHookUrl', label: 'website.settings.buildHookUrl', help: 'website.settings.buildHookUrlHelp', maxLength: 2000 }
    ],
    // Its path usually holds a token: stored encrypted, never sent back to the browser.
    secrets: ['buildHookUrl']
  },

  collections: websiteCollections,
  // A site starts with a header and a footer, as the old built-in ones looked (the site's header and footer as trees).
  onEnable: async (ctx) => {
    await createStartingParts(ctx)
  },
  saveChecks: { [PAGES]: allSaveChecks(pageSaveCheck, pageLayoutSaveCheck, localStylesSaveCheck, interactionsSaveCheck), [PARTS]: allSaveChecks(partSaveCheck, partInteractionsSaveCheck) },
  // A page's tree holds instances of the component library's components (editor plan C5), checked against it, and raw
  // HTML embeds only from whoever may manage them (editor plan rule 1).
  // Headers and footers are trees like pages (the site's header and footer as trees): the same components and rules.
  treeComponents: { [PAGES]: componentLookup, [PARTS]: componentLookup },
  treeEmbeds: { [PAGES]: 'website.embeds.manage', [PARTS]: 'website.embeds.manage' },
  // Who may change what on a page (editor plan C6, decision 0022): designers anything, builders components.
  treeRoles: { [PAGES]: { design: 'website.pages.design', build: 'website.pages.build' }, [PARTS]: { design: 'website.pages.design', build: 'website.pages.build' } },
  // A page's islands play its own interactions (editor plan C7).
  treeInteractions: { [PAGES]: pageInteractionLookup, [PARTS]: partInteractionLookup },
  // The styles compile last: they lock the styles' one row, so only once the page passed its other checks. Its
  // interactions are kept for the site as it is published (C7).
  publishChecks: {
    [PAGES]: allPublishChecks(templatePublishCheck, accessibilityPublishCheck, interactionsPublishCheck, compileStylesPublishCheck),
    [PARTS]: allPublishChecks(partAccessibilityPublishCheck, partInteractionsPublishCheck, compileStylesPublishCheck)
  },
  // The accessibility check's worker run, before the publish's transaction: it holds no lock or connection while it runs.
  publishPrechecks: { [PAGES]: accessibilityPrecheck, [PARTS]: partAccessibilityPrecheck },

  db: {
    tables: websiteTables,
    migrationsFolder: 'migrations',
    collectionTables
  },

  // Where its entries live on the site: pages at their slug, items under their collection's template (decision 0013).
  paths: { addresses: [pageAddresses, itemAddresses], itemPaths },

  // What the site's headers and footers show of the Navigation and Footer screens (server/layout-sources.ts).
  dataSources: [...LAYOUT_SOURCES],

  read: {
    routes: [
      { path: '/pages', summary: 'Every public address of the site in every language: id, slug, path, title and when it changed', handler: ctx => listPublicPages(ctx) },
      {
        path: '/pages/by-slug',
        summary: 'One published page with its tree of elements; no slug for the home page',
        query: BySlug,
        handler: (ctx, request) => {
          const { slug, locale } = BySlug.parse(request.query)
          return getPublicPage(ctx, slug, locale)
        }
      },
      { path: '/preview', summary: 'A draft page for the preview, with a signed preview token', query: PreviewQuery, handler: (ctx, request) => getPreviewPage(ctx, PreviewQuery.parse(request.query).token) },
      { path: '/canvas', summary: 'A draft page with its node tree, for the website editor\'s canvas, with a signed preview token', query: PreviewQuery, handler: (ctx, request) => getCanvasPage(ctx, PreviewQuery.parse(request.query).token) },
      {
        path: '/layout',
        summary: 'The default header and footer in a language, for a frontend\'s own pages',
        query: LayoutQuery,
        handler: (ctx, request) => getPublicLayout(ctx, LayoutQuery.parse(request.query).locale)
      },
      { path: '/redirects', summary: 'Every redirect', handler: ctx => listPublicRedirects(ctx) },
      { path: '/theme.css', summary: 'The theme as CSS variables, with the web fonts (text/css)', handler: ctx => themeCss(ctx) },
      { path: '/styles.css', summary: 'The site\'s styles as the last publish compiled them (text/css)', handler: ctx => stylesCss(ctx) }
    ],
    site: { keys: ['theme', 'fontFaces', 'navigation', 'footer', 'links'], read: siteParts }
  },

  // The site's own build hook, with each rebuild, each call kept as one of its builds.
  rebuild: siteRebuild(),
  mediaUsers: themeMediaUses,
  adminFrames: previewOrigins,

  hooks: {
    onAddressesMoved: (ctx, { moves, live }) => followMoves(ctx, moves, live).then(() => {}),
    onPluginSwitch: (ctx, event) => followPluginSwitch(ctx, event)
  },

  mcp: { tools: websiteTools },

  server: { routes },

  admin: {
    locales: 'admin/locales',
    pages: [
      { path: '/plugins/website/theme', name: 'website-theme', file: 'admin/ThemePage.vue' },
      { path: '/plugins/website/styles', name: 'website-styles', file: 'admin/StylesPage.vue' },
      { path: '/plugins/website/redirects', name: 'website-redirects', file: 'admin/RedirectsPage.vue' },
      { path: '/plugins/website/builds', name: 'website-builds', file: 'admin/BuildsPage.vue' },
      { path: '/plugins/website/components', name: 'website-components', file: 'admin/ComponentsPage.vue' },
      { path: '/plugins/website/parts', name: 'website-parts', file: 'admin/PartsPage.vue' },
      // The visual editor takes the whole window, with its own header and a way back: for a page, a component, or a
      // header or footer.
      { path: '/plugins/website/pages/:id/edit', name: 'website-editor', file: 'admin/EditorPage.vue', fullScreen: true },
      { path: '/plugins/website/components/:name/edit', name: 'website-component-editor', file: 'admin/EditorPage.vue', fullScreen: true },
      { path: '/plugins/website/parts/:id/edit', name: 'website-part-editor', file: 'admin/EditorPage.vue', fullScreen: true }
    ],
    // Its collections (pages, navigation, footer, posts) are in the content navigation, in their group "Site".
    sidebar: {
      group: { label: 'website.sidebar.group', icon: 'i-lucide-globe' },
      entries: [
        { label: 'website.sidebar.redirects', icon: 'i-lucide-signpost', to: '/plugins/website/redirects', requires: 'website.redirects.read' },
        { label: 'website.sidebar.theme', icon: 'i-lucide-palette', to: '/plugins/website/theme', requires: 'website.theme.update' },
        { label: 'website.sidebar.styles', icon: 'i-lucide-swatch-book', to: '/plugins/website/styles', requires: 'website.styles.read' },
        { label: 'website.sidebar.components', icon: 'i-lucide-component', to: '/plugins/website/components', requires: 'website.components.read' },
        { label: 'website.sidebar.parts', icon: 'i-lucide-panel-top', to: '/plugins/website/parts', requires: `collections.${PARTS}.read` },
        { label: 'website.sidebar.builds', icon: 'i-lucide-rocket', to: '/plugins/website/builds', requires: 'website.builds.read' }
      ]
    },
    widgets: [
      { id: 'pages', label: 'website.widgets.pages', file: 'admin/PagesWidget.vue', requires: `collections.${PAGES}.read`, size: 'large' },
      { id: 'builds', label: 'website.widgets.builds', file: 'admin/BuildsWidget.vue', requires: 'website.builds.read' }
    ],
    panels: [
      { id: 'editor', label: 'website.panels.editor', file: 'admin/EditorPanel.vue', requires: `collections.${PAGES}.read`, collections: [PAGES] },
      { id: 'accessibility', label: 'website.panels.accessibility', file: 'admin/AccessibilityPanel.vue', requires: `collections.${PAGES}.read`, collections: [PAGES] }
    ]
  },

  permissions: {
    actions: WEBSITE_ACTIONS,
    grants: {
      // As before the move: editors read the theme and styles, keep redirects and rebuild the site; the theme's and the
      // styles' changes are the admins'. Editors use components; making and changing them is the admins' (C5). Editors
      // and the AI are designers on pages, as before roles (C6, Dimitri, 29 October 2026): the AI's MCP tools add, move
      // and remove elements in drafts. Custom roles and data tokens make builders and content editors.
      // The AI's MCP tools also use the component library and change styles and animations (C8, Dimitri, 29 October 2026).
      ai: ['website.pages.design', 'website.pages.build', 'website.components.read', 'website.styles.read', 'website.styles.update'],
      editor: ['website.pages.design', 'website.pages.build', 'website.theme.read', 'website.styles.read', 'website.redirects.read', 'website.redirects.manage', 'website.builds.read', 'website.builds.trigger', 'website.components.read']
    }
  }
})

// The collections' slugs, for code that names them.
export { FOOTER, NAVIGATION, PAGES, POSTS }
