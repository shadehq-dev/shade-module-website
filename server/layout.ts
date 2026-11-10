import { getEntry, getEntryVersion, isShadeError, type ServiceContext } from '@shadestack/plugin-sdk/server'
import type * as z from 'zod'
import { FOOTER, NAVIGATION } from '../shared/collections.ts'
import { FooterContent, NavigationContent } from '../shared/layout.ts'

/*
 * The site layout: header navigation and footer, stored as the plugin's singleton collections `website-navigation`
 * and `website-footer` (decision 0013), edited like any entry. This reads the published layout for the read API's site
 * data and the MCP tools, in its own shapes (`NavigationContent`, `FooterContent`, `shared/layout.ts`).
 *
 * The public shape differs slightly from the stored entry data: an empty navigation CTA is `null` publicly and
 * `{ label: null, link: null }` in storage; an empty footer copyright is `''` publicly and `null` in storage.
 */

export type LayoutPart = 'navigation' | 'footer'

const SLUGS: Record<LayoutPart, string> = { navigation: NAVIGATION, footer: FOOTER }
const SCHEMAS = { navigation: NavigationContent, footer: FooterContent } as const

export type LayoutContent<K extends LayoutPart> = z.infer<(typeof SCHEMAS)[K]>

type Data = Record<string, unknown>

/** Stored entry data → public content. */
export function toLayoutContent<K extends LayoutPart>(part: K, data: Data): LayoutContent<K> {
  if (part === 'navigation') {
    const cta = data.cta as { label: string | null, link: unknown } | null
    return NavigationContent.parse({
      items: data.items,
      cta: cta && cta.label && cta.link ? { label: cta.label, link: cta.link } : null
    }) as LayoutContent<K>
  }
  return FooterContent.parse({
    columns: ((data.columns ?? []) as { title: string | null, links: unknown[] }[]).map(column => ({ title: column.title ?? '', links: column.links })),
    social: data.social,
    copyright: data.copyright ?? ''
  }) as LayoutContent<K>
}

/**
 * Published navigation or footer.
 * - Permission: the collection's read action (the plugin's reader has it).
 * - Never published (or never saved) → the schema's defaults, so the site always renders.
 * - `locale`: another language than the default (the caller checked it); untranslated text falls back.
 */
export async function getPublishedLayout<K extends LayoutPart>(ctx: ServiceContext, part: K, locale?: string): Promise<LayoutContent<K>> {
  const slug = SLUGS[part]
  const empty = SCHEMAS[part].parse({}) as LayoutContent<K>
  let publishedVersionId: string | null
  try {
    publishedVersionId = (await getEntry(ctx, slug, '1')).meta.publishedVersionId
  } catch (error) {
    if (isShadeError(error) && error.code === 'NOT_FOUND') return empty
    throw error
  }
  if (!publishedVersionId) return empty
  const version = await getEntryVersion(ctx, slug, '1', publishedVersionId, locale ? { locale } : {})
  return toLayoutContent(part, version.data)
}
