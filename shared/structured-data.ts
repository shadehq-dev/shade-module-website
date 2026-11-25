import * as z from 'zod'

/*
 * A page's structured data (schema.org JSON-LD) as typed presets, never free JSON. At most one of each. The page keeps
 * them as the `structuredData` group of `website-pages` (flat fields, so the entry form, translations and versions
 * work as for any group); the MCP tools take and give the nested shape below. `server/structured-data.ts` writes the
 * JSON-LD from them and from the page's own fields.
 */

export const APPLICATION_CATEGORIES = ['BusinessApplication', 'DeveloperApplication', 'MultimediaApplication', 'UtilitiesApplication', 'WebApplication'] as const
export const APPLICATION_CURRENCIES = ['EUR', 'GBP', 'USD'] as const

export const FaqEntry = z.strictObject({
  question: z.string().trim().min(1).max(300),
  answer: z.string().trim().min(1).max(1000)
})

/** The presets of one page. A preset left out is off. */
export const PageStructuredData = z.strictObject({
  /** The page is an article; `author` names a person (empty: the site's name, as an organisation). */
  article: z.strictObject({ author: z.string().trim().min(1).max(120).optional() }).optional(),
  /** The pages above this one in its address, from the home page down. */
  breadcrumb: z.boolean().optional(),
  /** Questions and answers that are also visible on the page. */
  faq: z.array(FaqEntry).max(20).optional(),
  application: z.strictObject({
    category: z.enum(APPLICATION_CATEGORIES),
    operatingSystem: z.string().trim().min(1).max(120).optional(),
    /** Absent: no price is stated. 0: free. */
    price: z.strictObject({ amount: z.number().min(0).max(1_000_000), currency: z.enum(APPLICATION_CURRENCIES) }).optional()
  }).optional()
})
export type PageStructuredData = z.infer<typeof PageStructuredData>

/** The group as the collection stores it (`null`s for what is empty). */
export interface StructuredDataGroup {
  article?: boolean | null
  articleAuthor?: string | null
  breadcrumb?: boolean | null
  faq?: readonly { question?: string | null, answer?: string | null }[] | null
  application?: boolean | null
  applicationCategory?: string | null
  applicationSystem?: string | null
  applicationPriceCents?: number | null
  applicationCurrency?: string | null
}

const isCategory = (value: unknown): value is typeof APPLICATION_CATEGORIES[number] => APPLICATION_CATEGORIES.includes(value as never)
const isCurrency = (value: unknown): value is typeof APPLICATION_CURRENCIES[number] => APPLICATION_CURRENCIES.includes(value as never)

/** The stored group as presets: what is switched on and complete. */
export function presetsOf(group: StructuredDataGroup | null | undefined): PageStructuredData {
  if (!group) return {}
  const faq = (group.faq ?? []).flatMap(row => row.question && row.answer ? [{ question: row.question, answer: row.answer }] : [])
  const price = typeof group.applicationPriceCents === 'number' && isCurrency(group.applicationCurrency)
    ? { amount: group.applicationPriceCents / 100, currency: group.applicationCurrency }
    : undefined
  return {
    ...(group.article ? { article: group.articleAuthor ? { author: group.articleAuthor } : {} } : {}),
    ...(group.breadcrumb ? { breadcrumb: true } : {}),
    ...(faq.length ? { faq } : {}),
    ...(group.application && isCategory(group.applicationCategory)
      ? { application: { category: group.applicationCategory, ...(group.applicationSystem ? { operatingSystem: group.applicationSystem } : {}), ...(price ? { price } : {}) } }
      : {})
  }
}

/** Presets as the collection stores them: every field of the group, so a preset left out switches it off. */
export function groupOf(presets: PageStructuredData): StructuredDataGroup {
  const application = presets.application
  return {
    article: !!presets.article,
    articleAuthor: presets.article?.author ?? null,
    breadcrumb: !!presets.breadcrumb,
    faq: presets.faq ?? [],
    application: !!application,
    applicationCategory: application?.category ?? null,
    applicationSystem: application?.operatingSystem ?? null,
    applicationPriceCents: application?.price ? Math.round(application.price.amount * 100) : null,
    applicationCurrency: application?.price?.currency ?? 'EUR'
  }
}
