import type { PlainValue } from '@shadestack/expressions'
import { pathOf } from '@shadestack/plugin-sdk/server'
import { pathIn, type PathIndex } from './paths.ts'
import { presetsOf, type StructuredDataGroup } from '../shared/structured-data.ts'

/*
 * A page's structured data (schema.org JSON-LD), written from its presets (`shared/structured-data.ts`) and its own
 * fields. `PublishedSeo.structuredData` carries it to the site, whose layout hands it to `headData`, which checks and
 * escapes it. Nothing here is free text from outside the page: what a preset says comes from fields of the page.
 */

type Json = Record<string, PlainValue>

export interface Crumb {
  name: string
  /** A path on the site. */
  path: string
}

export interface StructuredDataInput {
  group: StructuredDataGroup | null | undefined
  locale: string
  siteUrl: string
  siteName: string
  /** The page's own address, as a path. */
  path: string
  /** The page's title, and the SEO description and image the page ends up with. */
  title: string
  description: string
  imageUrl: string | null
  publishedAt: string
  updatedAt: string
  /** From the home page down to the page itself (`breadcrumbsOf`). */
  crumbs: readonly Crumb[]
}

const CONTEXT = 'https://schema.org'

/** The pages above a page, from the home page down, and the page itself: only those that are public in `locale`. */
export function breadcrumbsOf(index: PathIndex, locale: string, slug: string, title: string, own: Crumb['path'], siteName: string): Crumb[] {
  const segments = slug.split('/').filter(Boolean)
  const known = (candidate: string): Crumb | undefined => {
    const id = index.bySlug.get(locale)?.get(candidate)
    const path = id ? pathIn(index, id, locale) : undefined
    return id && path ? { name: index.pages.get(id)!.titles[locale] || siteName, path } : undefined
  }
  const home = known('')
  const crumbs: Crumb[] = [home ?? { name: siteName, path: pathOf(index.languages, locale, '') }]
  for (let length = 1; length < segments.length; length++) {
    const parent = known(segments.slice(0, length).join('/'))
    if (parent) crumbs.push(parent)
  }
  if (segments.length) crumbs.push({ name: title, path: own })
  return crumbs
}

/** The JSON-LD objects of a page's presets, in a fixed order; none when none is switched on and complete. */
export function structuredDataOf(input: StructuredDataInput): Json[] {
  const presets = presetsOf(input.group)
  const url = (path: string) => `${input.siteUrl}${path === '/' ? '' : path}`
  const out: Json[] = []
  if (presets.article) {
    out.push({
      '@context': CONTEXT,
      '@type': 'Article',
      'headline': input.title,
      ...(input.description ? { description: input.description } : {}),
      ...(input.imageUrl ? { image: [input.imageUrl] } : {}),
      'datePublished': input.publishedAt,
      'dateModified': input.updatedAt,
      'inLanguage': input.locale,
      'mainEntityOfPage': { '@type': 'WebPage', '@id': url(input.path) },
      'author': { '@type': presets.article.author ? 'Person' : 'Organization', 'name': presets.article.author ?? input.siteName },
      'publisher': { '@type': 'Organization', 'name': input.siteName, 'url': `${input.siteUrl}/` }
    })
  }
  if (presets.breadcrumb && input.crumbs.length > 1) {
    out.push({
      '@context': CONTEXT,
      '@type': 'BreadcrumbList',
      'itemListElement': input.crumbs.map((crumb, index) => ({ '@type': 'ListItem', 'position': index + 1, 'name': crumb.name, 'item': url(crumb.path) }))
    })
  }
  if (presets.faq) {
    out.push({
      '@context': CONTEXT,
      '@type': 'FAQPage',
      'inLanguage': input.locale,
      'mainEntity': presets.faq.map(entry => ({ '@type': 'Question', 'name': entry.question, 'acceptedAnswer': { '@type': 'Answer', 'text': entry.answer } }))
    })
  }
  if (presets.application) {
    const { category, operatingSystem, price } = presets.application
    out.push({
      '@context': CONTEXT,
      '@type': 'SoftwareApplication',
      'name': input.title,
      ...(input.description ? { description: input.description } : {}),
      ...(input.imageUrl ? { image: input.imageUrl } : {}),
      'url': url(input.path),
      'applicationCategory': category,
      ...(operatingSystem ? { operatingSystem } : {}),
      ...(price ? { offers: { '@type': 'Offer', 'price': price.amount.toFixed(2), 'priceCurrency': price.currency } } : {})
    })
  }
  return out
}
