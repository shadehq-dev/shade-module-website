import { actAsPlugin, languagesOf, readSiteSettings, type DataItem, type DataSource, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { getPublishedLayout } from './layout.ts'
import { pathIndex } from './paths.ts'
import { linksIn } from './read.ts'

/*
 * What the site's headers and footers show of the Navigation and Footer collections (Dimitri, 30 October 2026: the
 * menu stays content), as data sources their trees loop over: editors keep their screens, designers build around them.
 * Each link is resolved to its address in the page's language; a link to a page that isn't public there is left out,
 * and a column left without links too, as the old header and footer did. The menu's items say which one is the page
 * shown (`current`: its address is the page's, as the frontend gives it per page), so a menu binds `aria-current`
 * and a class to it: screen readers hear the current page, not only see it.
 *
 * | Source                 | Each item                                                                  |
 * | ---------------------- | -------------------------------------------------------------------------- |
 * | `website.navigation`   | a menu item: `label`, `url`, `newTab`, `current`, its `children` (one level) |
 * | `website.cta`          | the call to action, when there is one: `label`, `url`, `newTab`  |
 * | `website.footer`       | a column: `title`, its `links`                                   |
 * | `website.social`       | a social link: `platform`, its name `label`, `url`, Lucide `icon` |
 * | `website.footer-info`  | one item: the `copyright`, `{year}` replaced; split around it     |
 */

type Link = { kind: 'entry', id: string, anchor?: string, newTab?: boolean } | { kind: 'url', url: string, newTab?: boolean }
type Resolved = { url: string, newTab: boolean }

/** The platforms' names, and Lucide's icons for them where it has one (Lucide's `x` is a close icon: X is the bird). */
export const PLATFORMS: Readonly<Record<string, { label: string, icon: string }>> = {
  facebook: { label: 'Facebook', icon: 'facebook' },
  instagram: { label: 'Instagram', icon: 'instagram' },
  linkedin: { label: 'LinkedIn', icon: 'linkedin' },
  x: { label: 'X', icon: 'twitter' },
  youtube: { label: 'YouTube', icon: 'youtube' },
  tiktok: { label: 'TikTok', icon: '' },
  github: { label: 'GitHub', icon: 'github' },
  mastodon: { label: 'Mastodon', icon: '' }
}

/** The published navigation or footer in `locale`, with a resolver for its links. */
async function layoutIn<K extends 'navigation' | 'footer'>(caller: ServiceContext, part: K, locale: string | undefined) {
  // Public content: read as the plugin itself, with the grants it declares (decision 0011), whoever renders the site.
  const ctx = actAsPlugin(caller)
  const languages = languagesOf(await readSiteSettings(ctx.db))
  const code = locale && locale !== languages.default ? locale : languages.default
  const content = await getPublishedLayout(ctx, part, code === languages.default ? undefined : code)
  const links = await linksIn(ctx, await pathIndex(ctx.db, languages), [content], code)
  const resolve = (link: Link | null | undefined): Resolved | null => {
    if (!link) return null
    const href = link.kind === 'entry' ? links[link.id] : link.url
    if (href === undefined) return null
    return { url: link.kind === 'entry' && link.anchor ? `${href}#${link.anchor}` : href, newTab: link.newTab === true }
  }
  return { content, resolve }
}

const item = (id: string, data: Record<string, unknown>): DataItem => ({ id, data } as DataItem)
const linkFields = [
  { kind: 'text', name: 'label', label: 'Label' },
  { kind: 'url', name: 'url', label: 'Address' },
  { kind: 'toggle', name: 'newTab', label: 'Opens in a new tab' }
] as const

const menuFields = [...linkFields, { kind: 'toggle', name: 'current', label: 'The page shown' }] as const

export const navigationSource: DataSource = {
  name: 'website.navigation',
  label: 'Menu',
  description: 'The menu items of the Navigation screen, each with its dropdown items; current: the item of the page shown.',
  parameters: [],
  item: [...menuFields, { kind: 'repeater', name: 'children', label: 'Dropdown items', fields: [...menuFields] }],
  resolve: async (ctx, _parameters, { locale, page }) => {
    const { content, resolve } = await layoutIn(ctx, 'navigation', locale)
    // The page shown: its address exactly, so a link to a section of it (`/#pricing`) is not the page itself.
    const current = (link: Resolved) => ({ ...link, current: page !== undefined && link.url === page })
    return content.items.flatMap((entry, at) => {
      const link = resolve(entry.link as Link)
      if (!link) return []
      const children = entry.children.flatMap((child) => {
        const resolved = resolve(child.link as Link)
        return resolved ? [{ label: child.label, ...current(resolved) }] : []
      })
      return [item(`item-${at}`, { label: entry.label, ...current(link), children })]
    })
  }
}

export const ctaSource: DataSource = {
  name: 'website.cta',
  label: 'Call to action',
  description: 'The Navigation screen\'s call-to-action button, when it has one.',
  parameters: [],
  item: [...linkFields],
  resolve: async (ctx, _parameters, { locale }) => {
    const { content, resolve } = await layoutIn(ctx, 'navigation', locale)
    const link = content.cta ? resolve(content.cta.link as Link) : null
    return content.cta && link ? [item('cta', { label: content.cta.label, ...link })] : []
  }
}

export const footerSource: DataSource = {
  name: 'website.footer',
  label: 'Footer columns',
  description: 'The Footer screen\'s columns with their links.',
  parameters: [],
  item: [{ kind: 'text', name: 'title', label: 'Title' }, { kind: 'repeater', name: 'links', label: 'Links', fields: [...linkFields] }],
  resolve: async (ctx, _parameters, { locale }) => {
    const { content, resolve } = await layoutIn(ctx, 'footer', locale)
    return content.columns.flatMap((column, at) => {
      const links = column.links.flatMap((link) => {
        const resolved = resolve(link.link as Link)
        return resolved ? [{ label: link.label, ...resolved }] : []
      })
      return links.length ? [item(`column-${at}`, { title: column.title, links })] : []
    })
  }
}

export const socialSource: DataSource = {
  name: 'website.social',
  label: 'Social links',
  description: 'The Footer screen\'s social links, each with its platform\'s name and icon.',
  parameters: [],
  item: [
    { kind: 'text', name: 'platform', label: 'Platform' },
    { kind: 'text', name: 'label', label: 'Name' },
    { kind: 'url', name: 'url', label: 'Address' },
    { kind: 'text', name: 'icon', label: 'Icon' }
  ],
  resolve: async (ctx, _parameters, { locale }) => {
    const { content } = await layoutIn(ctx, 'footer', locale)
    return content.social.map((social, at) => item(`social-${at}`, {
      platform: social.platform,
      label: PLATFORMS[social.platform]?.label ?? social.platform,
      url: social.url,
      icon: PLATFORMS[social.platform]?.icon ?? ''
    }))
  }
}

export const footerInfoSource: DataSource = {
  name: 'website.footer-info',
  label: 'Closing words',
  description: 'The Footer screen\'s closing words, one item per paragraph (a blank line between them): {year} replaced by this year (the site\'s build), and split around its first {year}, for a year the visitor\'s browser keeps current.',
  parameters: [],
  item: [
    { kind: 'text', name: 'copyright', label: 'Closing words' },
    { kind: 'toggle', name: 'hasYear', label: 'Has the year' },
    { kind: 'text', name: 'before', label: 'Before the year' },
    { kind: 'text', name: 'after', label: 'After the year' }
  ],
  resolve: async (ctx, _parameters, { locale }) => {
    const { content } = await layoutIn(ctx, 'footer', locale)
    if (!content.copyright) return []
    const year = String(new Date().getUTCFullYear())
    // One item per paragraph, so the footer's loop writes each as its own: the copyright, then the licence.
    const paragraphs = content.copyright.split(/\n\s*\n/).map(paragraph => paragraph.trim()).filter(Boolean)
    return paragraphs.map((paragraph, index) => {
      const at = paragraph.indexOf('{year}')
      return item(index === 0 ? 'copyright' : `copyright-${index + 1}`, {
        copyright: paragraph.replaceAll('{year}', year),
        hasYear: at >= 0,
        before: at >= 0 ? paragraph.slice(0, at) : paragraph,
        after: at >= 0 ? paragraph.slice(at + '{year}'.length).replaceAll('{year}', year) : ''
      })
    })
  }
}

/** The layout's data sources, for the manifest's `dataSources`. */
export const LAYOUT_SOURCES: readonly DataSource[] = [navigationSource, ctaSource, footerSource, socialSource, footerInfoSource]
