import { and, ne, sql } from 'drizzle-orm'
import { assertCan, getEntry, languagesOf, pathOf, readSiteSettings, type ServiceContext } from '@shadestack/module-sdk/server'
import { PAGES } from '../shared/collections.ts'
import type { SeoWarning } from '../shared/seo.ts'
import { websitePages } from './collections.generated.sql.ts'

/*
 * The search engine lint beside the accessibility check: what a page's saved fields would show search engines that is
 * likely a mistake. Warnings only, never a refusal, and nothing stored: it is worked out when asked. A page without an
 * h1 is the accessibility check's (`heading-missing`), so it is not said twice here.
 */

/** At most this many other pages are named for a duplicate title. */
const NAMED = 3

interface SeoFields { title?: string | null, description?: string | null, noindex?: boolean | null, canonical?: string | null }

/** The address `canonical` names, or null when it isn't one. */
function addressOf(canonical: string): URL | null {
  try {
    return new URL(canonical)
  } catch {
    return null
  }
}

/** A path without its trailing slash, the root kept. */
const trimmed = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path)

/**
 * The warnings for page `id`'s saved working copy, in the default language:
 * - no meta description (search engines then show the site's, or pick words from the page);
 * - a title (its SEO title, else its title) another page's working copy has too, ignoring case;
 * - noindex on, which keeps it out of search results once published;
 * - a canonical address other than its own, on this site or another, which tells search engines to show that one.
 * Permission: the page's read action. NOT_FOUND for a page that isn't there.
 */
export async function seoWarnings(ctx: ServiceContext, id: string): Promise<SeoWarning[]> {
  assertCan(ctx.actor, `collections.${PAGES}.read`)
  const entry = await getEntry(ctx, PAGES, id)
  const data = entry.data as { title?: string | null, slug?: string | null, seo?: SeoFields | null, templateFor?: string | null }
  const seo = data.seo ?? {}
  const warnings: SeoWarning[] = []

  if (!seo.description?.trim()) warnings.push({ rule: 'seo-description', message: 'No meta description: search engines show the site\'s description, or words they pick from the page' })

  const title = (seo.title?.trim() || data.title?.trim()) ?? ''
  if (title && !data.templateFor) {
    const shown = sql`lower(trim(coalesce(nullif(trim(${websitePages.seoTitle}), ''), ${websitePages.title})))`
    const others = await ctx.db.select({ title: websitePages.title }).from(websitePages)
      .where(and(ne(websitePages.id, entry.id), sql`${shown} = ${title.toLowerCase()}`, sql`${websitePages.templateFor} is null`))
      .limit(NAMED)
    if (others.length) {
      warnings.push({ rule: 'seo-duplicate-title', message: `Another page has the same title in search results (${others.map(other => other.title ?? '').join(', ')}): give each page its own`, params: { pages: others.map(other => other.title ?? '').join(', ') } })
    }
  }

  if (seo.noindex) warnings.push({ rule: 'seo-noindex', message: 'Hidden from search engines: once published, it stays out of search results. Turn it off unless that is meant' })

  const canonical = seo.canonical?.trim()
  if (canonical) {
    const settings = await readSiteSettings(ctx.db)
    const site = addressOf(settings.siteUrl)
    const named = addressOf(canonical)
    const own = pathOf(languagesOf(settings), settings.languages.default, data.slug ?? '')
    if (named && site && named.host !== site.host) {
      warnings.push({ rule: 'seo-canonical-other-site', message: `The canonical address is on another site (${named.host}): search engines show that page instead of this one`, params: { host: named.host } })
    } else if (named && trimmed(named.pathname) !== trimmed(own)) {
      warnings.push({ rule: 'seo-canonical-elsewhere', message: `The canonical address is another page (${named.pathname}): search engines show that one instead of this one`, params: { path: named.pathname } })
    }
  }
  return warnings
}
