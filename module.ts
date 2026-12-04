import { defineModule, type PublishCheck, type SaveCheck } from '@shadestack/module-sdk/server'
import * as z from 'zod'
import { WEBSITE_ACTIONS } from './shared/actions.ts'
import { FOOTER, NAVIGATION, PAGES, PARTS, POSTS, THEME, websiteCollections } from './shared/collections.ts'
import { SETTINGS_FIELDS } from './shared/settings.ts'
import { createStartingParts, pageLayoutSaveCheck, partSaveCheck } from './server/parts.ts'
import { EMBED_CONSENT_CATEGORIES } from './shared/embeds.ts'
import { ContributedStarters } from './shared/starters.ts'
import { accessibilityPrecheck, accessibilityPublishCheck, accessibilityTask, partAccessibilityPrecheck, partAccessibilityPublishCheck } from './server/accessibility.ts'
import { interactionsPublishCheck, interactionsSaveCheck, partInteractionsPublishCheck, partInteractionsSaveCheck } from './server/interactions.ts'
import { collectionTables } from './server/collections.generated.sql.ts'
import { siteRebuild } from './server/builds.ts'
import { websiteTools } from './server/mcp.ts'
import { pageSaveCheck, templatePublishCheck } from './server/pages.ts'
import { itemAddresses, itemPaths, pageAddresses } from './server/paths.ts'
import { previewOrigins } from './server/preview.ts'
import { getCanvasPage, getPreviewPage, getPublicLayout, getPublicPage, listPublicPages, listPublicRedirects, siteParts, stylesCss, themeCss, themeStyles } from './server/read.ts'
import { followMoves, followModuleSwitch } from './server/redirects.ts'
import { routes } from './server/routes.ts'
import { LAYOUT_SOURCES } from './server/layout-sources.ts'
import { designCheck } from './server/design.ts'
import { compileStylesPublishCheck, localStylesSaveCheck, partCompileStylesPublishCheck, partLocalStylesSaveCheck } from './server/styles.ts'
import { themeCheck, themeMediaUses, themePublishCheck, themeSaveCheck } from './server/theme.ts'
import { treeCheck, treeComponentsSaveCheck } from './server/trees.ts'
import { navigationFoldSaveCheck } from './server/navigation-folds.ts'
import { websiteTables } from './server/website.sql.ts'

export * from './shared/actions.ts'
export * from './shared/collections.ts'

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
 * Website editing as an official module (decision website:0001): pages, navigation, footer and posts as its collections, the
 * theme, the site's styles, redirects, item templates and item pages (decision website:0001), previews and the site's builds.
 * Its part of the read API serves the site under the module's prefix, where SHADE's site and the framework packages
 * read it (`/api/v1/content/website/pages` …). Install it for clients with a site; an instance without one has none of it.
 */
export default defineModule({
  name: 'website',
  version: '0.1.0',
  shade: '^0.1.0-next.0',
  description: 'Pages, navigation, footer, posts, the theme, redirects, previews and the site\'s builds.',
  // What it may do (SHADE decision 0011): its admin and token routes, serving its read models and the site data
  // (content), taking part in every rebuild, calling the build hook its admin sets (network, from the buildHookUrl
  // setting), downloading a Google font an admin imports into the media library (network: Google Fonts), framing the Preview address in the admin (allowedSources), its places in the admin, hearing moved addresses and other modules switched (subscribe), and keeping the site data's navigation, footer and links between publishes (cache).
  capabilities: {
    http: {},
    content: {},
    rebuild: {},
    network: { hosts: ['fonts.googleapis.com', 'fonts.gstatic.com'], fromSettings: ['buildHookUrl'] },
    allowedSources: {},
    adminPlaces: {},
    consent: {},
    subscribe: {},
    cache: {}
  },

  // The outside players and maps a page may hold (SHADE decision 0017 point 6): each provider a consent category, its
  // host a frame source of the site, so the site asks the visitor first and the "Video or map" starter can place one.
  allowedSources: { site: { frame: EMBED_CONSENT_CATEGORIES.flatMap(category => category.hosts) } },
  consent: { categories: EMBED_CONSENT_CATEGORIES },

  // What other modules may give the editor (SHADE decision 0012): starter components, added to the library when an admin
  // chooses (the booking form, the cart). Only while they and this module are on; never a requirement either way.
  accepts: { starters: ContributedStarters },

  // What the module's own reader reads for the read API (decision 0011): its collections, drafts included for previews
  // (signed preview tokens only), the published site (other modules' public collections' published entries, for their
  // item pages) and media.
  uses: [
    'content.read',
    'media.read',
    'collections.website-pages.read',
    'collections.website-navigation.read',
    'collections.website-footer.read',
    'collections.website-posts.read',
    'collections.website-parts.read',
    'collections.website-theme.read',
    // The events it hears (moved addresses, another module switched) are handled as the module itself (SHADE decision
    // 0014) and ask for the rebuild that publishes the redirects they made.
    'rebuild.request'
  ],

  settings: {
    fields: SETTINGS_FIELDS,
    // Its path usually holds a token: stored encrypted, never sent back to the browser.
    secrets: ['buildHookUrl']
  },

  collections: websiteCollections,
  // A site starts with a header and a footer, as the old built-in ones looked (the site's header and footer as trees).
  onEnable: async (ctx) => {
    await createStartingParts(ctx)
  },
  saveChecks: {
    [PAGES]: allSaveChecks(pageSaveCheck, pageLayoutSaveCheck, localStylesSaveCheck, interactionsSaveCheck, treeComponentsSaveCheck(PAGES), navigationFoldSaveCheck),
    [PARTS]: allSaveChecks(partSaveCheck, partLocalStylesSaveCheck, partInteractionsSaveCheck, treeComponentsSaveCheck(PARTS), navigationFoldSaveCheck),
    // The theme's web fonts are WOFF2 files, and the consent banner stays readable against the site's styles.
    [THEME]: themeSaveCheck
  },
  // A page's and a header's or footer's content (the json field `website:tree`, server/trees.ts): a node tree of the
  // component library's components (editor plan C5), raw HTML embeds only from whoever may manage them (rule 1), what
  // each editor role may change (C6, decision website:0003), the entry's own interactions (C7) and media of the right types.
  // A page's and a part's `design` (`website:design`, server/design.ts): the mark of its own styles and animations.
  // The theme's tokens (`website:theme`, server/theme.ts): its schema, the CSS injection guard.
  fieldChecks: { tree: treeCheck, design: designCheck, theme: themeCheck },
  // The styles compile last: they lock the styles' one row, so only once the page passed its other checks. Its
  // interactions are kept for the site as it is published (C7).
  publishChecks: {
    [PAGES]: allPublishChecks(templatePublishCheck, accessibilityPublishCheck, interactionsPublishCheck, compileStylesPublishCheck),
    [PARTS]: allPublishChecks(partAccessibilityPublishCheck, partInteractionsPublishCheck, partCompileStylesPublishCheck),
    // The theme's save checks again, the styles' row locked first (W7's order).
    [THEME]: themePublishCheck
  },
  // The accessibility check's worker run, before the publish's transaction: it holds no lock or connection while it runs.
  publishPrechecks: { [PAGES]: accessibilityPrecheck, [PARTS]: partAccessibilityPrecheck },
  // The accessibility check itself, in a worker thread with its budget (SHADE decision 0013 point 21).
  threadTasks: { accessibility: accessibilityTask },

  db: {
    tables: websiteTables,
    migrationsFolder: 'migrations',
    collectionTables
  },

  // Where its entries live on the site: pages at their slug, items under their collection's template (decision website:0001).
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
      { path: '/styles.css', summary: 'The site\'s styles as the last publish compiled them, without the theme\'s variables (text/css)', handler: ctx => stylesCss(ctx) }
    ],
    site: { keys: ['theme', 'fontFaces', 'navigation', 'footer', 'links'], read: siteParts }
  },

  // The site's own build hook, with each rebuild, each call kept as one of its builds in core's log of build hooks
  // (swept and purged there: Settings, Data retention, the build hook log).
  rebuild: siteRebuild(),
  // SHADE's own page for a signed link (an appointment's cancel link) takes the site's theme, so it looks like the site.
  links: { theme: ctx => themeStyles(ctx) },
  mediaUsers: themeMediaUses,
  adminFrames: previewOrigins,

  // Its redirects follow core's moved addresses and other modules' switches (SHADE decisions website:0001 and 0014).
  on: {
    'paths.addresses.moved': async (ctx, event) => {
      await followMoves(ctx, event.data.moves, event.data.live)
    },
    'packages.module.switched': (ctx, event) => followModuleSwitch(ctx, event.data)
  },

  mcp: { tools: websiteTools },

  server: { routes },

  admin: {
    locales: 'admin/locales',
    pages: [
      { path: '/modules/website/theme', name: 'website-theme', file: 'admin/ThemePage.vue' },
      { path: '/modules/website/styles', name: 'website-styles', file: 'admin/StylesPage.vue' },
      { path: '/modules/website/redirects', name: 'website-redirects', file: 'admin/RedirectsPage.vue' },
      { path: '/modules/website/builds', name: 'website-builds', file: 'admin/BuildsPage.vue' },
      { path: '/modules/website/components', name: 'website-components', file: 'admin/ComponentsPage.vue' },
      { path: '/modules/website/parts', name: 'website-parts', file: 'admin/PartsPage.vue' },
      // The visual editor takes the whole window, with its own header and a way back: for a page, a component, or a
      // header or footer.
      { path: '/modules/website/pages/:id/edit', name: 'website-editor', file: 'admin/EditorPage.vue', fullScreen: true },
      { path: '/modules/website/components/:name/edit', name: 'website-component-editor', file: 'admin/EditorPage.vue', fullScreen: true },
      { path: '/modules/website/parts/:id/edit', name: 'website-part-editor', file: 'admin/EditorPage.vue', fullScreen: true }
    ],
    // Its tools are in the sidebar's Website section, with its collections (pages, navigation, footer, posts…).
    sidebar: {
      group: { label: 'website.sidebar.group', icon: 'i-lucide-globe', section: 'website' },
      entries: [
        { label: 'website.sidebar.redirects', icon: 'i-lucide-signpost', to: '/modules/website/redirects', requires: 'website.redirects.read' },
        { label: 'website.sidebar.theme', icon: 'i-lucide-palette', to: '/modules/website/theme', requires: `collections.${THEME}.update` },
        { label: 'website.sidebar.styles', icon: 'i-lucide-swatch-book', to: '/modules/website/styles', requires: 'website.styles.read' },
        { label: 'website.sidebar.components', icon: 'i-lucide-component', to: '/modules/website/components', requires: 'website.components.read' },
        { label: 'website.sidebar.parts', icon: 'i-lucide-panel-top', to: '/modules/website/parts', requires: `collections.${PARTS}.read` },
        { label: 'website.sidebar.builds', icon: 'i-lucide-rocket', to: '/modules/website/builds', requires: 'website.builds.read' }
      ]
    },
    widgets: [
      { id: 'pages', label: 'website.widgets.pages', file: 'admin/PagesWidget.vue', requires: `collections.${PAGES}.read`, size: 'wide' },
      { id: 'builds', label: 'website.widgets.builds', file: 'admin/BuildsWidget.vue', requires: 'website.builds.read', size: 'medium' }
    ],
    panels: [
      { id: 'editor', label: 'website.panels.editor', file: 'admin/EditorPanel.vue', requires: `collections.${PAGES}.read`, collections: [PAGES] },
      { id: 'accessibility', label: 'website.panels.accessibility', file: 'admin/AccessibilityPanel.vue', requires: `collections.${PAGES}.read`, collections: [PAGES] }
    ]
  },

  permissions: {
    actions: WEBSITE_ACTIONS,
    grants: {
      // As before the move: editors read the styles (and the theme, by its collection's access), keep redirects and
      // rebuild the site; the theme's and the styles' changes are the admins'. Editors use components; making and changing them is the admins' (C5). Editors
      // and the AI are designers on pages, as before roles (C6, Dimitri, 29 October 2026): the AI's MCP tools add, move
      // and remove elements in drafts. Custom roles and data tokens make builders and content editors.
      // The AI's MCP tools also use the component library and change styles and animations (C8, Dimitri, 29 October 2026), and
      // make a component of nodes of a page (`website_make_component`, WS1, Dimitri, 26 November 2026).
      ai: ['website.pages.design', 'website.pages.build', 'website.components.read', 'website.components.manage', 'website.styles.read', 'website.styles.update'],
      editor: ['website.pages.design', 'website.pages.build', 'website.styles.read', 'website.redirects.read', 'website.redirects.manage', 'website.builds.read', 'website.builds.trigger', 'website.components.read']
    }
  }
})
