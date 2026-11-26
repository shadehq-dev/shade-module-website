import { and, eq, like } from 'drizzle-orm'
import {
  can,
  createEntry,
  getEntry,
  inTransaction,
  parseInput,
  readSiteSettings,
  saveEntry,
  validation,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import type { Interaction } from '@shadestack/interactions'
import type { TreeNode } from '@shadestack/tree'
import * as z from 'zod'
import { PAGES } from '../shared/collections.ts'
import { copiedInteractions, playedIn, withRenamedPlays } from '../shared/copying.ts'
import { DuplicatePageInput, type PageWithDraft } from '../shared/pages.ts'
import { websitePages, websitePagesLocales } from './collections.generated.sql.ts'
import { getTreeInteractions, saveTreeInteractions } from './interactions.ts'
import { getPage } from './pages.ts'
import { getStyles, saveStyles } from './styles.ts'

/*
 * Copies: a page as a new draft, and the own styles and animations of copied nodes. A copy keeps what the page is made of and
 * none of what it has been: not its publication, not its redirects.
 */

/** The title of a copy: `Over ons` → `Over ons (copy)`. */
const copyTitle = (title: string): string => `${title} (copy)`

/**
 * The slug of a copy: `-copy` on its last part (`vergelijk/a` → `vergelijk/a-copy`), `-copy-2`, `-copy-3` … when that
 * is taken; the home page's empty slug becomes `copy`.
 */
export function copySlug(slug: string, taken: ReadonlySet<string>): string {
  const cut = slug.lastIndexOf('/')
  const parent = slug.slice(0, cut + 1)
  const last = slug.slice(cut + 1)
  const base = last ? `${last}-copy` : 'copy'
  for (let count = 1; ; count++) {
    const candidate = `${parent}${count === 1 ? base : `${base}-${count}`}`
    if (!taken.has(candidate)) return candidate
  }
}

/** The slugs the working copies of pages hold that start like `slug`'s copies, in the default language or in `locale`. */
async function slugsLike(ctx: ServiceContext, slug: string, locale?: string): Promise<Set<string>> {
  const pattern = `${slug.replace(/[%_\\]/g, '\\$&')}%`
  const rows = locale
    ? await ctx.db.select({ slug: websitePagesLocales.slug }).from(websitePagesLocales).where(and(eq(websitePagesLocales.locale, locale), like(websitePagesLocales.slug, pattern)))
    : await ctx.db.select({ slug: websitePages.slug }).from(websitePages).where(like(websitePages.slug, pattern))
  return new Set(rows.flatMap(row => row.slug === null ? [] : [row.slug]))
}

interface PageFields {
  title: string | null
  slug: string | null
  seo: { title: string | null, description: string | null } | null
  structuredData: { articleAuthor: string | null, faq: { id: string, question: string | null, answer: string | null }[] | null } | null
  templateFor: string | null
}

type Translations = NonNullable<z.output<typeof DuplicatePageInput>['translations']>
type Faq = NonNullable<NonNullable<PageFields['structuredData']>['faq']>

/** Refuses a language that is not one of the site's other languages. */
function checkLanguages(translations: Translations | undefined, others: readonly { code: string }[]): void {
  const unknown = Object.keys(translations ?? {}).filter(code => !others.some(other => other.code === code))
  if (unknown.length) throw validation('Invalid input', unknown.map(code => ({ path: `translations.${code}`, message: 'Not one of the site\'s other languages' })))
}

/**
 * What a copy is created from, in the default language: the page's fields with a new title and slug, and its FAQ
 * entries without their ids (the copy's own). Not an item template, and not what makes a page a template or its design.
 */
async function copiedData(tx: ServiceContext, data: PageFields & Record<string, unknown>, input: z.output<typeof DuplicatePageInput>): Promise<Record<string, unknown>> {
  if (data.templateFor) throw validation('A template for item pages can\'t be copied: a collection has one', [{ path: 'pageId', message: 'This page is the template for the items of a collection' }])
  const slug = input.slug ?? copySlug(data.slug ?? '', await slugsLike(tx, data.slug ?? ''))
  const { templateFor: _templateFor, itemPath: _itemPath, design: _design, ...kept } = data as Record<string, unknown>
  const structured = (data.structuredData ?? {}) as Record<string, unknown>
  return {
    ...kept,
    title: input.title ?? copyTitle(data.title ?? ''),
    slug,
    // Items of a repeater get new ids: the copy's own.
    structuredData: { ...structured, faq: (data.structuredData?.faq ?? []).map(({ question, answer }) => ({ question, answer })) }
  }
}

/** The SEO texts of a language that have a translation. */
const translatedSeo = (text: PageFields, missing: ReadonlySet<string>) => ({
  ...(!missing.has('seo.title') && text.seo?.title ? { title: text.seo.title } : {}),
  ...(!missing.has('seo.description') && text.seo?.description ? { description: text.seo.description } : {})
})

/** The FAQ entries of a language that have a translation, on the ids of the copy's entries (`madeFaq`, in the same order). */
function translatedFaq(text: PageFields, missing: ReadonlySet<string>, madeFaq: Faq) {
  return (text.structuredData?.faq ?? []).flatMap((item, index) => {
    const target = madeFaq[index]
    const question = !missing.has(`structuredData.faq.${index}.question`) ? item.question : null
    const answer = !missing.has(`structuredData.faq.${index}.answer`) ? item.answer : null
    return target && (question || answer) ? [{ id: target.id, ...(question ? { question } : {}), ...(answer ? { answer } : {}) }] : []
  })
}

/** The structured data of a language that has a translation: the article's author and the FAQ entries. */
function translatedStructured(text: PageFields, missing: ReadonlySet<string>, madeFaq: Faq) {
  const faq = translatedFaq(text, missing, madeFaq)
  const author = !missing.has('structuredData.articleAuthor') ? text.structuredData?.articleAuthor : null
  return author || faq.length ? { structuredData: { ...(author ? { articleAuthor: author } : {}), ...(faq.length ? { faq } : {}) } } : {}
}

/**
 * What a copy takes from the page in one other language: a title and slug (given, or the page's with `-copy` when it has
 * its own), its SEO and structured data that have a translation. Empty when there is nothing.
 */
async function translationOf(tx: ServiceContext, id: string, code: string, given: Translations[string] | undefined, madeFaq: Faq): Promise<Record<string, unknown>> {
  const there = await getEntry(tx, PAGES, id, { locale: code })
  const missing = new Set(there.meta.missing ?? [])
  const text = there.data as unknown as PageFields
  const title = given?.title ?? (!missing.has('title') && text.title ? copyTitle(text.title) : undefined)
  const own = !missing.has('slug') && text.slug !== null
  const translatedSlug = given?.slug ?? (own ? copySlug(text.slug!, await slugsLike(tx, text.slug!, code)) : undefined)
  const seo = translatedSeo(text, missing)
  return {
    ...(title ? { title } : {}),
    ...(translatedSlug ? { slug: translatedSlug } : {}),
    ...(Object.keys(seo).length ? { seo } : {}),
    ...translatedStructured(text, missing, madeFaq)
  }
}

/** Saves the copy's other languages from the page's, one version after the other. */
async function copyTranslations(tx: ServiceContext, id: string, made: Awaited<ReturnType<typeof createEntry>>, others: readonly { code: string }[], given: Translations | undefined): Promise<void> {
  let latest = made.meta.latestVersionId
  const madeFaq = ((await getEntry(tx, PAGES, made.id)).data as unknown as PageFields).structuredData?.faq ?? []
  for (const { code } of others) {
    const translation = await translationOf(tx, id, code, given?.[code], madeFaq)
    if (!Object.keys(translation).length) continue
    latest = (await saveEntry(tx, PAGES, made.id, { data: translation, baseVersionId: latest, locale: code })).meta.latestVersionId
  }
}

/** The own styles and animations of the page, for the copy: when the caller may change them. */
async function copyDesign(tx: ServiceContext, id: string, madeId: string): Promise<void> {
  if (can(tx.actor, 'website.styles.update')) {
    const sheet = await getStyles(tx)
    const own = sheet.local?.[id]
    if (own && Object.keys(own).length) await saveStyles(tx, { ...sheet, local: { ...sheet.local, [madeId]: structuredClone(own) } })
  }
  if (can(tx.actor, 'website.styles.update') && can(tx.actor, 'website.pages.design')) {
    const animations = await getTreeInteractions(tx, id)
    if (animations.length) await saveTreeInteractions(tx, madeId, { interactions: animations })
  }
}

/**
 * A new draft page from a page's latest draft, in every language: its title, slug and SEO per language, its content
 * (whose texts hold every language), header and footer, structured data, and, when the caller may change them, its own
 * styles and animations. The slug of every language that has its own gets `-copy` (the pair stays a pair); a language
 * without one keeps following the default language's. Not copied: whether it is published, its redirects, and an item
 * template (a collection has one). Permission `collections.website-pages.create`; all or nothing.
 */
export async function duplicatePage(ctx: ServiceContext, id: string, raw: z.input<typeof DuplicatePageInput>): Promise<PageWithDraft> {
  const input = parseInput(DuplicatePageInput, raw)
  const { languages } = await readSiteSettings(ctx.db)
  checkLanguages(input.translations, languages.others)
  const created = await inTransaction(ctx, async (tx) => {
    const source = await getEntry(tx, PAGES, id)
    const made = await createEntry(tx, PAGES, { data: await copiedData(tx, source.data as unknown as PageFields & Record<string, unknown>, input) })
    await copyTranslations(tx, id, made, languages.others, input.translations)
    await copyDesign(tx, id, made.id)
    return made.id
  })
  return getPage(ctx, created)
}

/**
 * Gives the own styles of copied nodes to their copies: `ids` maps each old node id to its copy's, `from` and `to` are
 * the page ids (or `component-<name>`) of the trees they are in. The copies must be in the saved draft of their page
 * already, as styles of nodes it doesn't show are dropped. Does nothing when no copied node has own styles or the
 * caller may not change styles.
 */
export async function copyOwnStyles(ctx: ServiceContext, from: string, to: string, ids: ReadonlyMap<string, string>): Promise<void> {
  if (!can(ctx.actor, 'website.styles.update')) return
  const sheet = await getStyles(ctx)
  const own = sheet.local?.[from] ?? {}
  const copied = Object.fromEntries([...ids].flatMap(([old, copy]) => own[old] ? [[copy, structuredClone(own[old])]] : []))
  if (!Object.keys(copied).length) return
  await saveStyles(ctx, { ...sheet, local: { ...sheet.local, [to]: { ...sheet.local?.[to], ...copied } } })
}

/**
 * The animations of tree `to` once the copies of nodes of tree `from` are in it: its own, and copies of those of
 * `from` that go with the copied nodes (`copiedInteractions`; `ids` maps each old node id to its copy's). The
 * `playInteraction`s in `copies` (fresh copies: changed in place) are renamed to match. Undefined when none go, or
 * the caller may not change animations: then the copies are saved without them, as before.
 */
export async function animationsForCopy(ctx: ServiceContext, from: string, to: string, copies: readonly TreeNode[], ids: ReadonlyMap<string, string>): Promise<Interaction[] | undefined> {
  if (!can(ctx.actor, 'website.styles.update') || !can(ctx.actor, 'website.pages.design')) return undefined
  const source = await getTreeInteractions(ctx, from)
  const there = from === to ? source : await getTreeInteractions(ctx, to)
  const copied = copiedInteractions(source, ids, there.map(interaction => interaction.id), playedIn(copies))
  if (!copied.interactions.length) return undefined
  withRenamedPlays(copies, copied.renamed)
  return [...there, ...copied.interactions]
}

/** The ids of `ids` that have own styles in tree `treeId`; none when the caller may not read styles. */
export async function ownStyledAmong(ctx: ServiceContext, treeId: string, ids: ReadonlySet<string>): Promise<string[]> {
  if (!can(ctx.actor, 'website.styles.read')) return []
  const own = (await getStyles(ctx)).local?.[treeId] ?? {}
  return [...ids].filter(id => own[id])
}

/**
 * Moves the own styles of nodes `moved` from page `pageId` to the new component `name` (its tree id is `component-<name>`),
 * which has them as its own now. Permission `website.styles.update`, when there is anything to move.
 */
export async function moveOwnStyles(ctx: ServiceContext, pageId: string, name: string, moved: ReadonlySet<string>): Promise<void> {
  const styled = await ownStyledAmong(ctx, pageId, moved)
  if (!styled.length) return
  const sheet = await getStyles(ctx)
  const own = sheet.local?.[pageId] ?? {}
  const rest = Object.fromEntries(Object.entries(own).filter(([id]) => !moved.has(id)))
  const taken = Object.fromEntries(styled.map(id => [id, own[id]!]))
  await saveStyles(ctx, { ...sheet, local: { ...sheet.local, [pageId]: rest, [`component-${name}`]: taken } })
}
