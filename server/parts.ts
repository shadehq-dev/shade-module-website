import { and, eq, isNotNull, ne } from 'drizzle-orm'
import {
  conflict,
  createEntry,
  deleteEntry,
  getEntry,
  getEntryVersion,
  inTransaction,
  listEntries,
  notFound,
  languagesOf,
  publishEntry,
  readSiteSettings,
  requestRebuild,
  saveEntry,
  trashedEntryIds,
  type DbOrTx,
  type SaveCheck,
  type ServiceContext
} from '@shadestack/module-sdk/server'
import { validateStyles } from '@shadestack/styles'
import { asNodeTree, emptyTree, type NodeTree } from '@shadestack/tree'
import { PARTS } from '../shared/collections.ts'
import { websiteParts, websitePartsVersions } from './collections.generated.sql.ts'
import { publishedPartInteractions } from './interactions.ts'
import { layoutStarter } from './starters/index.ts'
import { partStyledNodes, PART_TREE, readStyleSheet } from './styles.ts'
import { websitePartStyles } from './website.sql.ts'
import type { PublishedPart } from '@shadestack/render/published'

/*
 * The site's headers and footers (Dimitri, 30 October 2026): trees in the `website-parts` collection, one default of
 * each kind, others picked by the pages that want them (a page's `layout`: a header or footer of its own, or none).
 * A published page carries the ones it shows (`PublishedPage.header`, `.footer`), resolved here; the site renders them
 * around it. Their local styles and interactions are stored apart (`website_part_styles`, `website_part_interactions`),
 * under the tree id `part-<id>`; a published part carries the interactions its last publish kept.
 */

export type PartKind = 'header' | 'footer'

/** A header or footer as the AI's tools list it (`website_list_parts`). */
export interface PartSummary {
  id: string
  title: string
  kind: PartKind
  default: boolean
  status: string
  hasUnpublishedChanges: boolean
}

/** A header or footer with its latest version as `draft`, as the AI's tools read and change it. */
export interface PartWithDraft extends PartSummary {
  draft: { id: string, content: NodeTree } | null
}

const summaryOf = (entry: { id: string, data: Record<string, unknown>, meta: { status: string, hasUnpublishedChanges: boolean } }): PartSummary => ({
  id: entry.id,
  title: typeof entry.data.title === 'string' ? entry.data.title : '',
  kind: entry.data.kind === 'footer' ? 'footer' : 'header',
  default: entry.data.default === true,
  status: entry.meta.status,
  hasUnpublishedChanges: entry.meta.hasUnpublishedChanges
})

/** The site's headers and footers, by kind then title. Permission `collections.website-parts.read`. */
export async function listPartSummaries(ctx: ServiceContext): Promise<PartSummary[]> {
  const { items } = await listEntries(ctx, PARTS, { page: 1, perPage: 100, sort: 'title' })
  return items.map(summaryOf).sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title))
}

/** A header or footer with its latest version as `draft`. Permission `collections.website-parts.read`; NOT_FOUND. */
export async function getPartDraft(ctx: ServiceContext, id: string): Promise<PartWithDraft> {
  const entry = await getEntry(ctx, PARTS, id)
  let draft: PartWithDraft['draft'] = null
  if (entry.meta.latestVersionId) {
    const version = await getEntryVersion(ctx, PARTS, entry.id, entry.meta.latestVersionId)
    draft = { id: version.id, content: asNodeTree(version.data.content ?? emptyTree()) }
  }
  return { ...summaryOf(entry), draft }
}

/**
 * Makes a header or footer, unpublished and not the default (a person publishes it and makes it the default), its
 * content through the save checks. Permission `collections.website-parts.create`.
 */
export async function createPartDraft(ctx: ServiceContext, input: { title: string, kind: PartKind, content: unknown }): Promise<PartWithDraft> {
  const made = await createEntry(ctx, PARTS, { data: { title: input.title, kind: input.kind, default: false, content: input.content } })
  return getPartDraft(ctx, made.id)
}

/**
 * Saves a header's or footer's new content as a new version of its draft, from `baseVersionId` (CONFLICT when
 * someone saved in between), through its save checks as every save. Permission `collections.website-parts.update`.
 */
export async function savePartDraft(ctx: ServiceContext, id: string, input: { content: unknown, baseVersionId: string | null, note?: string }): Promise<{ id: string }> {
  const current = await getEntry(ctx, PARTS, id)
  const saved = await saveEntry(ctx, PARTS, current.id, { data: { ...current.data, content: input.content }, baseVersionId: input.baseVersionId, ...(input.note ? { note: input.note } : {}) })
  return { id: saved.meta.latestVersionId! }
}

/** A page's pick of header and footer, as its `layout` field group holds it. */
interface Layout {
  header?: string | null
  noHeader?: boolean
  footer?: string | null
  noFooter?: boolean
}

/**
 * The header or footer a page shows: none when it says so, its own pick when that one is published and of this kind,
 * else the published default of this kind, else none. In `locale` (the default language when undefined).
 */
export async function partFor(ctx: ServiceContext, kind: PartKind, layout: Layout | null | undefined, locale?: string): Promise<PublishedPart | null> {
  const row = await shownPart(ctx.db, kind, layout)
  if (!row?.publishedVersionId) return null
  const version = await getEntryVersion(ctx, PARTS, row.id, row.publishedVersionId, locale ? { locale } : {})
  const tree = asNodeTree(version.data.content)
  return { id: `${PART_TREE}${row.id}`, tree, localStyles: await partStyledNodes(ctx.db, row.id, tree), interactions: await publishedPartInteractions(ctx.db, row.id) }
}

/** Which part a page shows of `kind` (as `partFor` says), its row, read from `db`; null for none. */
async function shownPart(db: DbOrTx, kind: PartKind, layout: Layout | null | undefined) {
  if (kind === 'header' ? layout?.noHeader : layout?.noFooter) return null
  const picked = kind === 'header' ? layout?.header : layout?.footer
  const published = and(eq(websiteParts.kind, kind), isNotNull(websiteParts.publishedVersionId))
  const [own] = picked ? await db.select().from(websiteParts).where(and(published, eq(websiteParts.id, picked))) : []
  const [row] = own ? [own] : await db.select().from(websiteParts).where(and(published, eq(websiteParts.default, true))).limit(1)
  return row ?? null
}

/**
 * The published tree a page shows of `kind`, with its tree id, as stored (every language in it), for checks that run
 * in a transaction (`db`, which may hold the only connection): the accessibility check of a page with its layout.
 */
export async function shownPartTree(db: DbOrTx, kind: PartKind, layout: Layout | null | undefined): Promise<{ id: string, tree: NodeTree } | null> {
  const row = await shownPart(db, kind, layout)
  if (!row?.publishedVersionId) return null
  const [version] = await db.select({ content: websitePartsVersions.content }).from(websitePartsVersions).where(eq(websitePartsVersions.id, row.publishedVersionId))
  return version ? { id: `${PART_TREE}${row.id}`, tree: version.content ?? emptyTree() } : null
}

/**
 * Creates the starting header and footer (`layoutStarter`, as the old built-in ones looked), published as the defaults,
 * with their own styles: when the module is switched on, and from the Header and footer screen while there are none.
 * It does nothing when the site has a header or footer already. Permission: creating and publishing the collection's
 * entries (`createEntry` and `publishEntry` check them).
 */
export async function createStartingParts(ctx: ServiceContext): Promise<{ created: boolean }> {
  const [existing] = await ctx.db.select({ id: websiteParts.id }).from(websiteParts).limit(1)
  if (existing) return { created: false }
  const languages = languagesOf(await readSiteSettings(ctx.db))
  const codes = [languages.default, ...languages.visible]
  // Their texts first, outside the transaction: reading them takes a connection of its own, and the transaction may
  // hold the only one.
  const starters = { header: await layoutStarter(ctx, 'header', codes), footer: await layoutStarter(ctx, 'footer', codes) }
  // One transaction: a step that fails leaves no half of a header and footer behind for the guard above to keep.
  await inTransaction(ctx, async (tx) => {
    for (const [kind, title] of [['header', 'Header'], ['footer', 'Footer']] as const) {
      const { tree, local } = starters[kind]
      const entry = await createEntry(tx, PARTS, { data: { title, kind, default: true, content: tree } })
      const sheet = await readStyleSheet(tx.db)
      const result = validateStyles({ ...sheet, local: { ...sheet.local, [`${PART_TREE}${entry.id}`]: local } })
      // Written here: styles that don't pass are a bug in the starting trees.
      if (!result.ok) throw new Error(`Starting ${kind} styles: ${result.issues.map(issue => `${issue.path}: ${issue.message}`).join('; ')}`)
      const rows = Object.entries(result.styles.local?.[`${PART_TREE}${entry.id}`] ?? {}).map(([nodeId, style]) => ({ part: entry.id, nodeId, style: style as { rules: unknown[] } }))
      if (rows.length) await tx.db.insert(websitePartStyles).values(rows)
      await publishEntry(tx, PARTS, entry.id, {})
    }
  })
  return { created: true }
}

/**
 * Makes a header or footer the default of its kind, in place of the one there was (the Header and footer screen): the
 * old one stops being the default first, then this one becomes it. Both are settings of the parts, shown at once on
 * the pages that pick no other, so the site is rebuilt. Permission: updating the collection's entries (`saveEntry`
 * checks it). NOT_FOUND for a part that doesn't exist.
 */
export async function makeDefaultPart(ctx: ServiceContext, id: string): Promise<void> {
  const part = await getEntry(ctx, PARTS, id)
  if (part.data.default === true) return
  const kind = part.data.kind === 'footer' ? 'footer' : 'header'
  // One transaction: if the new default cannot be saved, the old one stays.
  await inTransaction(ctx, async (tx) => {
    const others = await tx.db.select({ id: websiteParts.id, title: websiteParts.title }).from(websiteParts).where(and(eq(websiteParts.kind, kind), eq(websiteParts.default, true), ne(websiteParts.id, id)))
    // One in the trash keeps being the default until it is restored or deleted forever (decision 0008 point 14).
    const trashed = await trashedEntryIds(tx.db, PARTS, others.map(other => other.id))
    const inTrash = others.find(other => trashed.has(other.id))
    if (inTrash) throw conflict(defaultInTrash(inTrash.title, kind))
    for (const other of others) {
      const entry = await getEntry(tx, PARTS, other.id)
      await saveEntry(tx, PARTS, other.id, { data: { ...entry.data, default: false }, baseVersionId: entry.meta.latestVersionId })
    }
    await saveEntry(tx, PARTS, id, { data: { ...part.data, default: true }, baseVersionId: part.meta.latestVersionId })
  })
  requestRebuild(ctx, `The default ${kind} changed`)
}

/**
 * Moves a header or footer to the trash, where a person restores it or removes it for good, refusing one the site still
 * shows: the default of its kind (shown on every page that picks no other; it stays the default from the trash) with
 * CONFLICT, and one a page picks with core's CONFLICT naming the page. In one transaction with the part's row locked
 * first, so it can't become the default between the check and the delete. Permission `collections.website-parts.delete`;
 * NOT_FOUND.
 */
export async function deletePart(ctx: ServiceContext, id: string): Promise<{ partId: string, title: string, trashed: true }> {
  const entry = await getEntry(ctx, PARTS, id)
  return inTransaction(ctx, async (tx) => {
    const [row] = await tx.db.select({ title: websiteParts.title, kind: websiteParts.kind, default: websiteParts.default }).from(websiteParts).where(eq(websiteParts.id, entry.id)).for('update')
    if (!row) throw notFound('There is no such header or footer')
    const title = row.title ?? ''
    if (row.default === true) {
      throw conflict(`"${title}" is the default ${row.kind === 'footer' ? 'footer' : 'header'}, shown on every page that picks no other: make another one the default first`)
    }
    await deleteEntry(tx, PARTS, entry.id)
    return { partId: entry.id, title, trashed: true as const }
  })
}

/** A page's picks: its header is a header and its footer a footer. */
export const pageLayoutSaveCheck: SaveCheck = async (tx, { data }) => {
  const layout = (data.layout ?? {}) as Layout
  const issues: { path: string, message: string }[] = []
  for (const kind of ['header', 'footer'] as const) {
    const picked = layout[kind]
    if (!picked) continue
    const [row] = await (tx as DbOrTx).select({ kind: websiteParts.kind }).from(websiteParts).where(eq(websiteParts.id, picked))
    if (row && row.kind !== kind) issues.push({ path: `layout.${kind}`, message: kind === 'header' ? 'Pick a header here, not a footer' : 'Pick a footer here, not a header' })
  }
  return issues
}

/**
 * One default of each kind: saving a second default is refused, naming the one there is. The database holds the rule
 * (the partial unique index `website_parts_kind_when_default_unique`, from the collection's `indexes`); this check
 * only gives the better answer first.
 */
export const partSaveCheck: SaveCheck = async (tx, { id, data }) => {
  if (data.default !== true) return []
  const kind = data.kind === 'footer' ? 'footer' : 'header'
  const [other] = await (tx as DbOrTx).select({ id: websiteParts.id, title: websiteParts.title }).from(websiteParts)
    .where(and(eq(websiteParts.kind, kind), eq(websiteParts.default, true), id ? ne(websiteParts.id, id) : undefined))
  if (!other) return []
  const trashed = (await trashedEntryIds(tx as DbOrTx, PARTS, [other.id])).has(other.id)
  return [{ path: 'default', message: trashed ? defaultInTrash(other.title, kind) : `"${other.title}" is the default ${kind} already: make it not the default first` }]
}

/** What a second default is told while the default of its kind is in the trash, where it keeps being the default. */
function defaultInTrash(title: string | null, kind: string): string {
  return `"${title ?? ''}" in the trash is the default ${kind} still: restore it, or delete it forever first`
}
