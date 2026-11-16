/**
 * Permissions of the website plugin (decision 0013). Pages, the navigation, the footer and posts have their
 * collections' own (`collections.website-pages.*` …); these are the rest of the website.
 *
 * The editor's roles (editor plan C6, decision 0022) on pages: a designer (`website.pages.design`) changes anything,
 * locks included; a builder (`website.pages.build`) places, moves and removes components from the library and fills
 * their slots; whoever else may change a page is a content editor: texts, media and properties. Admins and editors
 * and the AI are designers; a custom role makes builders and content editors, and a data token that may write pages
 * is a content editor.
 *
 * Each action with its classes (decision 0050 point 4): none of them has any.
 */
export const WEBSITE_ACTIONS = {
  /** Change anything on a page: elements, styles, logic, and the locks (C6). */
  'website.pages.design': [],
  /** Place, move and remove components on a page, and fill their slots (C6). */
  'website.pages.build': [],
  /** See the theme. */
  'website.theme.read': [],
  /** Change the theme (decision 0013): admins by default, as before. */
  'website.theme.update': [],
  /** See the site's styles (classes, variables, breakpoints; decision 0015). */
  'website.styles.read': [],
  /** Change the site's styles. */
  'website.styles.update': [],
  'website.redirects.read': [],
  /** Add and remove redirects (decision 0013); moved pages add theirs automatically. */
  'website.redirects.manage': [],
  /** See the site's builds and whether it is up to date. */
  'website.builds.read': [],
  /** Rebuild the site now ("Rebuild now"). */
  'website.builds.trigger': [],
  /** See the component library (editor plan C5): everyone who builds pages uses its components. */
  'website.components.read': [],
  /** Make, change and remove components: a change shows on every page using one, so admins by default. */
  'website.components.manage': [],
  /**
   * Add and change raw HTML embeds on pages and in components (editor plan rule 1: a separate permission): admins by
   * default. Without it, a page's embeds are kept as they are when it is saved.
   */
  'website.embeds.manage': []
} as const

declare module '@shadestack/plugin-sdk/shared' {
  interface ActionRegistry {
    'website.pages.design': true
    'website.pages.build': true
    'website.theme.read': true
    'website.theme.update': true
    'website.styles.read': true
    'website.styles.update': true
    'website.redirects.read': true
    'website.redirects.manage': true
    'website.builds.read': true
    'website.builds.trigger': true
    'website.components.read': true
    'website.components.manage': true
    'website.embeds.manage': true
  }
}
