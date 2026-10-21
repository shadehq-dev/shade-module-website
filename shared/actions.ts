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
  /** See the site's deploys and whether it is up to date. */
  'website.deploys.read',
  /** Rebuild the site now ("Deploy now"). */
  'website.deploys.trigger'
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
    'website.deploys.read': true
    'website.deploys.trigger': true
  }
}
