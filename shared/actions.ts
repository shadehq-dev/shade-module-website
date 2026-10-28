/**
 * Permissions of the website plugin (decision 0013). Pages, the navigation, the footer and posts have their
 * collections' own (`collections.website-pages.*` …); these are the rest of the website.
 */
export const WEBSITE_ACTIONS = [
  /** See the theme and its custom CSS. */
  'website.theme.read',
  /** Change the theme and the custom CSS (decision 0013): admins by default, as before. */
  'website.theme.update',
  /** See the site's styles (classes, variables, breakpoints; decision 0015). */
  'website.styles.read',
  /** Change the site's styles. */
  'website.styles.update',
  'website.redirects.read',
  /** Add and remove redirects (decision 0013); moved pages add theirs automatically. */
  'website.redirects.manage',
  /** See the site's builds and whether it is up to date. */
  'website.builds.read',
  /** Rebuild the site now ("Rebuild now"). */
  'website.builds.trigger',
  /** See the component library (editor plan C5): everyone who builds pages uses its components. */
  'website.components.read',
  /** Make, change and remove components: a change shows on every page using one, so admins by default (until C6's roles). */
  'website.components.manage',
  /**
   * Add and change raw HTML embeds on pages and in components (editor plan rule 1: a separate permission): admins by
   * default, until C6's roles. Without it, a page's embeds are kept as they are when it is saved.
   */
  'website.embeds.manage'
] as const

export type WebsiteAction = (typeof WEBSITE_ACTIONS)[number]

declare module '@shadestack/plugin-sdk/shared' {
  interface ActionRegistry {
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
