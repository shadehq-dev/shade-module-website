import { and, eq, inArray } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import {
  actAsModule,
  assertCan,
  can,
  conflict,
  getPublicMediaById,
  inTransaction,
  normalizeUuid,
  recordAudit,
  teamMemberIdOf,
  validation,
  versionsAwaitingPublish,
  withDb,
  type DbOrTx,
  type PublishCheck,
  type SaveCheck,
  type ServiceContext
} from '@shadestack/module-sdk/server'
import { INTERACTIONS_VERSION, missingStyles, type Interaction, type SiteInteractions } from '@shadestack/interactions'
import { navigationFoldCss } from '@shadestack/render/navigation-fold'
import { compileStyles, consentContrastIssues, emptyStyleSheet, styleReferences, themeVariables, validateStyles, type LocalStyle, type StyleSheet } from '@shadestack/styles'
import { asNodeTree, idsIn, walkNodes, type NodeTree } from '@shadestack/tree'
import { PAGES } from '../shared/collections.ts'
import type { SavedStyleSheet } from '../shared/styles.ts'
import { websitePages, websitePagesVersions, websiteParts, websitePartsVersions } from './collections.generated.sql.ts'
import { readDraftTheme, readPublishedTheme } from './theme.ts'
import { designIsCurrent, markDesign } from './design.ts'
import { assertFoldBreakpointsKept, usedFolds, type Publishing } from './navigation-folds.ts'
import { STYLES_ROW_ID, websiteComponentInteractions, websiteComponents, websiteComponentStyles, websiteLocalStyles, websitePageInteractions, websitePartInteractions, websitePartStyles, websitePublishedLocalStyles, websitePublishedPartStyles, websiteStyles } from './website.sql.ts'

/** The tree id a component's own nodes' local styles are kept under (editor plan C5): `component-<name>`. */
const COMPONENT_TREE = 'component-'
/** A header's or footer's tree id: `part-<id>` (the site's header and footer as trees). */
export const PART_TREE = 'part-'

/*
 * The site's styles (decisions website:0001, 0015), kept beside the trees: breakpoints, container queries, variables and
 * classes in `website_styles`, each node's local styles in `website_local_styles`, by tree id (the page's id) and node
 * id. The theme's tokens are the default variables (`themeVariables`): its collection `theme` always comes first and is
 * never stored, so the theme screen stays where the theme is changed. The editors see the theme's latest draft, the
 * site its published version.
 * - Saving runs `validateStyles` and stores the copy it gives back.
 * - Saving a page removes, in the save's transaction, the local styles of its nodes that are gone
 *   (`styleReferences(…).orphanLocalStyles`): in neither its working copy, its published version nor a version a
 *   release, a schedule or a review holds to publish (`versionsAwaitingPublish`), so a draft never takes styling off
 *   the live site or off a version about to go live, and a new node given a removed node's id never gets them back.
 *   Publishing a page removes those its new published version dropped that nothing else has; saving the styles stores none of nodes that are gone; deleting a
 *   page removes all of its own (on delete cascade).
 * - Publishing a page or a header or footer runs `compileStyles` over the whole sheet and keeps the CSS it gives
 *   (`website_styles.compiled_css`). The sheet it compiles holds each page's and part's own styles as that page or part
 *   last published them (`website_published_local_styles`, `website_published_part_styles`), so a change of one page's
 *   own styles reaches the site only when that page is published (WS-AI U1, server/design.ts): its publish copies them
 *   there when the version published carries their mark. A save of the styles that changes a page's or part's own
 *   styles saves a new version of it (`markDesign`). Classes, variables, breakpoints and components' own styles are the
 *   site's design, live with the next publish of anything.
 * - A node's `styles` lock (editor plan C6, decision website:0003) keeps its own styles: only a designer
 *   (`website.pages.design`) changes the local styles of a node of a page, header or footer that is locked in its working copy.
 */

const ROW_ID = STYLES_ROW_ID
export const THEME_COLLECTION = 'theme'

/**
 * The whole sheet as validation and the compiler see it: the theme's variables first, then the stored sheet, then every
 * local style: the theme's latest draft and pages' and parts' styles as they are being edited, or with `published` the
 * published theme and the styles their last publish put live.
 */
export async function readStyleSheet(db: DbOrTx, published = false): Promise<StyleSheet> {
  const [[row], pageStyles, componentStyles, partStyles, theme] = await Promise.all([
    db.select().from(websiteStyles).where(eq(websiteStyles.id, ROW_ID)),
    db.select().from(published ? websitePublishedLocalStyles : websiteLocalStyles),
    db.select().from(websiteComponentStyles),
    db.select().from(published ? websitePublishedPartStyles : websitePartStyles),
    published ? readPublishedTheme(db) : readDraftTheme(db)
  ])
  const stored = row?.sheet ?? emptyStyleSheet()
  const byTree: Record<string, Record<string, LocalStyle>> = {}
  const local = [
    ...pageStyles,
    ...componentStyles.map(style => ({ treeId: `${COMPONENT_TREE}${style.component}`, nodeId: style.nodeId, style: style.style })),
    ...partStyles.map(style => ({ treeId: `${PART_TREE}${style.part}`, nodeId: style.nodeId, style: style.style }))
  ]
  for (const style of local) (byTree[style.treeId] ??= {})[style.nodeId] = style.style as LocalStyle
  return {
    ...stored,
    variables: [themeVariables(theme), ...stored.variables.filter(collection => collection.id !== THEME_COLLECTION)],
    ...(local.length ? { local: byTree } : {})
  }
}

/**
 * Locks the styles' one row until `tx` ends (concurrency pass W1, W8), before the sheet is read: whatever is built
 * from the sheet is then written over the sheet it was built from, never over one saved meanwhile. Saving the styles
 * locks it too. Before the first save there is no row to lock.
 */
export async function lockStyleSheet(tx: DbOrTx): Promise<void> {
  await tx.select({ id: websiteStyles.id }).from(websiteStyles).where(eq(websiteStyles.id, ROW_ID)).for('update')
}

/** The sheet's revision: when its row was last saved (ISO 8601), or null while nothing was saved yet. */
const revisionOf = (row: { updatedAt: Date } | undefined): string | null => row?.updatedAt.toISOString() ?? null

/**
 * The site's styles with their revision, for the editor. Permission `website.styles.read`. The revision is read before
 * the sheet, so a save landing in between makes the revision older than the sheet and the next save a conflict, never a
 * silent overwrite.
 */
export async function getStyles(ctx: ServiceContext): Promise<SavedStyleSheet> {
  assertCan(ctx.actor, 'website.styles.read')
  const [row] = await ctx.db.select({ updatedAt: websiteStyles.updatedAt }).from(websiteStyles).where(eq(websiteStyles.id, ROW_ID))
  return { ...await readStyleSheet(ctx.db), revision: revisionOf(row) }
}

/**
 * Replaces the site's styles (the editor sends the whole sheet).
 * - Permission `website.styles.update`.
 * - The theme's collection is the theme's: what is sent under `theme` is replaced by the theme draft's variables.
 * - `validateStyles` on the whole sheet (VALIDATION with its issues); the copy it gives back is what is stored, never
 *   the caller's object. Local styles only of pages that exist (VALIDATION for another tree id), and only of nodes the
 *   page still shows (its working copy, its published version or a version waiting to be published): those of nodes
 *   that are gone (a stale sheet) are left out, so they never reattach to a new node given that id.
 * - The starting point (`base`) changes only while no rule is set at a breakpoint (VALIDATION): switching turns what
 *   every breakpoint means around (Dimitri, 28 October 2026).
 * - The body carries the `revision` of the sheet it was based on (as `getStyles` gave it; null when none was saved
 *   yet), else VALIDATION. When someone saved the styles since, CONFLICT and nothing changes, since this replaces the
 *   whole sheet. The row is locked for the check, so two saves never both pass it.
 * - In one transaction: the sheet, and every local style replaced. Audited `website.styles.update`. Nothing goes live
 *   until a page is published, which compiles the styles. A page or part whose own styles changed gets a new version
 *   with their mark (`markDesign`, which needs its collection's update action), so they go live only with it.
 */
export async function saveStyles(ctx: ServiceContext, input: unknown): Promise<SavedStyleSheet> {
  assertCan(ctx.actor, 'website.styles.update')
  const theme = themeVariables(await readDraftTheme(ctx.db))
  const { revision, sent } = sentStyles(input)
  const styles = validatedStyles(theme, sent)
  const { local = {}, ...sheet } = styles
  await inTransaction(ctx, async (txCtx) => {
    const tx = txCtx.db
    const current = await lockedSheet(tx, revision)
    await assertConsentReadable(tx, styles)
    assertBaseKept(current, sheet, local)
    await assertAnimationStylesKept(tx, styles)
    await assertFoldBreakpointsKept(tx, styles)
    await dropGoneNodes(tx, local, await knownTrees(tx, Object.keys(local)))
    if (!can(ctx.actor, 'website.pages.design')) await assertStyleLocksKept(tx, local)
    const changed = await changedOwnStyles(tx, local)
    const localStyles = await writeStyles(ctx, tx, sheet, local)
    await recordAudit(tx, ctx, { action: 'website.styles.update', targetType: 'styles', summary: 'Changed the site\'s styles', meta: { classes: sheet.classes.length, localStyles } })
    await markDesign(txCtx, changed, 'Changed its own styles')
  })
  return getStyles(ctx)
}

/** Every node's local styles, by tree id, then node id. */
type LocalStyles = NonNullable<StyleSheet['local']>
/** The sheet without its local styles: what `website_styles` keeps. */
type SheetRow = Omit<StyleSheet, 'local'>
/** The trees of the sent local styles that exist: the components with their trees, and the headers and footers. */
interface KnownTrees { components: Map<string, NodeTree>, parts: Set<string> }

/** The body's `revision` (a string, or null when none was saved yet; else VALIDATION) and the sheet sent with it. */
function sentStyles(input: unknown): { revision: string | null, sent: Partial<StyleSheet> } {
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input as Partial<StyleSheet> & { revision?: unknown } : {}
  const { revision, ...sent } = body
  if (revision === undefined || (revision !== null && typeof revision !== 'string')) {
    throw validation('Invalid styles', [{ path: 'revision', message: 'The revision of the styles this change is based on is needed (a string, or null when none was saved yet)' }])
  }
  return { revision, sent }
}

/** The copy `validateStyles` gives back of the sent sheet, with the theme draft's variables as its `theme` (else VALIDATION). */
function validatedStyles(theme: StyleSheet['variables'][number], sent: Partial<StyleSheet>): StyleSheet {
  const candidate = { ...sent, variables: [theme, ...(Array.isArray(sent.variables) ? sent.variables.filter(collection => collection?.id !== THEME_COLLECTION) : [])] }
  const result = validateStyles(candidate)
  if (!result.ok) throw validation('Invalid styles', result.issues.map(issue => ({ path: issue.path, message: issue.message })))
  return result.styles
}

/** Locks the styles' row and gives it, CONFLICT when someone saved the styles since `revision`. */
async function lockedSheet(tx: DbOrTx, revision: string | null): Promise<{ sheet: SheetRow, updatedAt: Date } | undefined> {
  const [current] = await tx.select({ sheet: websiteStyles.sheet, updatedAt: websiteStyles.updatedAt }).from(websiteStyles).where(eq(websiteStyles.id, ROW_ID)).for('update')
  if (revisionOf(current) !== revision) throw conflict('The styles of the site were changed by someone else since you read them: read them again and redo the change')
  return current
}

/**
 * The consent banner's own variables keep it readable (decision 0017: restyled, never hidden), against the theme as it
 * is live (a draft is checked when it is published): a theme publish holds the styles' row (shared) until it commits,
 * so one at the same moment is seen (W7).
 */
async function assertConsentReadable(tx: DbOrTx, styles: StyleSheet): Promise<void> {
  const unreadable = consentContrastIssues({ variables: [themeVariables(await readPublishedTheme(tx)), ...styles.variables.filter(collection => collection.id !== THEME_COLLECTION)] })
  if (unreadable.length) throw validation('Invalid styles', unreadable)
}

/** The starting point turns what every breakpoint means around: it changes only while no rule is set at one. */
function assertBaseKept(current: { sheet: SheetRow } | undefined, sheet: SheetRow, local: LocalStyles): void {
  const before = current?.sheet.base ?? emptyStyleSheet().base
  const atBreakpoints = [...sheet.classes.map(item => item.rules), ...Object.values(local).flatMap(nodes => Object.values(nodes).map(style => style.rules))]
    .some(rules => rules.some(rule => rule.breakpoint !== undefined))
  if (sheet.base !== before && atBreakpoints) {
    throw validation('Invalid styles', [{ path: 'base', message: 'The starting point (desktop-first or mobile-first) can change only while no style is set at a breakpoint' }])
  }
}

/** A breakpoint or colour variable an animation uses stays (editor plan C7). */
async function assertAnimationStylesKept(tx: DbOrTx, styles: StyleSheet): Promise<void> {
  const missing = missingStyles(await allInteractions(tx), styles)
  if (missing.length) {
    throw validation('Invalid styles', missing.slice(0, 20).map(use => use.breakpoint
      ? { path: 'breakpoints', message: `The breakpoint ${use.breakpoint} is used by the animation ${use.interaction}` }
      : { path: 'variables', message: `The colour ${use.variable} is used by the animation ${use.interaction}` }))
  }
}

/**
 * A tree is a page (by its id), a component (`component-<name>`, C5) or a header or footer (`part-<id>`): VALIDATION
 * for a tree that is none of the site's.
 */
async function knownTrees(tx: DbOrTx, trees: readonly string[]): Promise<KnownTrees> {
  const pageTrees = trees.filter(tree => !tree.startsWith(COMPONENT_TREE) && !tree.startsWith(PART_TREE))
  const componentTrees = trees.filter(tree => tree.startsWith(COMPONENT_TREE))
  const partTrees = trees.filter(tree => tree.startsWith(PART_TREE))
  const partIds = partTrees.map(tree => tree.slice(PART_TREE.length)).filter(id => /^[0-9a-f-]{36}$/i.test(id))
  const parts = new Set(partIds.length ? (await tx.select({ id: websiteParts.id }).from(websiteParts).where(inArray(websiteParts.id, partIds))).map(row => `${PART_TREE}${row.id}`) : [])
  const pagesKnown = pageTrees.length ? new Set((await tx.select({ id: websitePages.id }).from(websitePages).where(inArray(websitePages.id, pageTrees.filter(tree => /^[0-9a-f-]{36}$/i.test(tree))))).map(row => row.id)) : new Set<string>()
  const components = componentTrees.length
    ? new Map((await tx.select({ name: websiteComponents.name, tree: websiteComponents.tree }).from(websiteComponents).where(inArray(websiteComponents.name, componentTrees.map(tree => tree.slice(COMPONENT_TREE.length))))).map(row => [`${COMPONENT_TREE}${row.name}`, row.tree]))
    : new Map<string, NodeTree>()
  const unknown = trees.filter(tree => !pagesKnown.has(tree) && !components.has(tree) && !parts.has(tree))
  if (unknown.length) throw validation('Invalid styles', unknown.map(tree => ({ path: `local.${tree}`, message: 'Local styles belong to a page, a component, a header or a footer of the site' })))
  return { components, parts }
}

/** Leaves out of `local` the styles of nodes its tree no longer shows, so they never reattach to a new node given that id. */
async function dropGoneNodes(tx: DbOrTx, local: LocalStyles, known: KnownTrees): Promise<void> {
  for (const [tree, nodes] of Object.entries(local)) {
    const shown = known.components.has(tree) ? idsIn(known.components.get(tree)!.nodes) : known.parts.has(tree) ? await partShownIds(tx, tree.slice(PART_TREE.length)) : await shownNodeIds(tx, tree)
    for (const orphan of orphansOf(tree, Object.keys(nodes), shown)) delete nodes[orphan]
  }
}

/**
 * Stores the sheet without the theme's collection and replaces every local style, pages', components' and headers' and
 * footers' each in their own table; gives the number of pages' local styles stored.
 */
async function writeStyles(ctx: ServiceContext, tx: DbOrTx, sheet: SheetRow, local: LocalStyles): Promise<number> {
  const stored = { ...sheet, variables: sheet.variables.filter(collection => collection.id !== THEME_COLLECTION) }
  await tx.insert(websiteStyles).values({ id: ROW_ID, sheet: stored, updatedBy: teamMemberIdOf(ctx) })
    .onConflictDoUpdate({ target: websiteStyles.id, set: { sheet: stored, updatedBy: teamMemberIdOf(ctx), updatedAt: new Date() } })
  await tx.delete(websiteLocalStyles)
  await tx.delete(websiteComponentStyles)
  await tx.delete(websitePartStyles)
  const all = Object.entries(local).flatMap(([treeId, nodes]) => Object.entries(nodes).map(([nodeId, style]) => ({ treeId, nodeId, style: style as { rules: unknown[] } })))
  const rows = all.filter(row => !row.treeId.startsWith(COMPONENT_TREE) && !row.treeId.startsWith(PART_TREE))
  const componentRows = all.filter(row => row.treeId.startsWith(COMPONENT_TREE)).map(row => ({ component: row.treeId.slice(COMPONENT_TREE.length), nodeId: row.nodeId, style: row.style }))
  const partRows = all.filter(row => row.treeId.startsWith(PART_TREE)).map(row => ({ part: row.treeId.slice(PART_TREE.length), nodeId: row.nodeId, style: row.style }))
  for (let at = 0; at < rows.length; at += 500) await tx.insert(websiteLocalStyles).values(rows.slice(at, at + 500))
  for (let at = 0; at < componentRows.length; at += 500) await tx.insert(websiteComponentStyles).values(componentRows.slice(at, at + 500))
  for (let at = 0; at < partRows.length; at += 500) await tx.insert(websitePartStyles).values(partRows.slice(at, at + 500))
  return rows.length
}

/**
 * The pages and parts whose own styles `local` (every local style as it will be stored) changes from those stored:
 * each gets a new version with their mark (`markDesign`).
 */
async function changedOwnStyles(tx: DbOrTx, local: Record<string, Record<string, unknown>>): Promise<({ page: string } | { part: string })[]> {
  const before = new Map<string, Record<string, unknown>>()
  const add = (key: string, nodeId: string, style: unknown) => {
    const nodes = before.get(key) ?? {}
    nodes[nodeId] = style
    before.set(key, nodes)
  }
  for (const row of await tx.select().from(websiteLocalStyles)) add(row.treeId, row.nodeId, row.style)
  for (const row of await tx.select().from(websitePartStyles)) add(`${PART_TREE}${row.part}`, row.nodeId, row.style)
  const keys = new Set([...before.keys(), ...Object.keys(local)].filter(key => !key.startsWith(COMPONENT_TREE)))
  return [...keys]
    .filter(key => canonical(before.get(key) ?? {}) !== canonical(local[key] ?? {}))
    .map(key => (key.startsWith(PART_TREE) ? { part: key.slice(PART_TREE.length) } : { page: key }))
}

/**
 * The ids of the nodes a page still shows, or may show once a version waiting for it goes live: those of its working
 * copy (`working`, or the stored one), of its published version (`published`, or the stored one), and of every version
 * a release, a schedule or a review holds to publish (`versionsAwaitingPublish`), since each goes live as it was kept.
 * A node is gone only when none of them has it: removing a node in a draft leaves its styling on the live page, and on
 * a version waiting to go live, until the page is published without it and nothing waits with it.
 */
export async function shownNodeIds(tx: DbOrTx, pageId: string, given: { working?: unknown, published?: unknown } = {}): Promise<Set<string>> {
  const ids = new Set<string>()
  const add = (content: unknown) => void idsIn(asNodeTree(content).nodes, ids)
  const [row] = await tx.select({ content: websitePages.content, publishedVersionId: websitePages.publishedVersionId }).from(websitePages).where(eq(websitePages.id, pageId))
  add('working' in given ? given.working : row?.content)
  const waiting = await versionsAwaitingPublish(tx, PAGES, pageId)
  if ('published' in given) add(given.published)
  else if (row?.publishedVersionId) waiting.push(row.publishedVersionId)
  // Version ids are uuids; one that isn't (a row written past the services) names no version.
  const versions = [...new Set(waiting.flatMap(id => normalizeUuid(id) ?? []))]
  if (versions.length) {
    const kept = await tx.select({ content: websitePagesVersions.content }).from(websitePagesVersions)
      .where(and(eq(websitePagesVersions.parentId, pageId), inArray(websitePagesVersions.id, versions)))
    for (const version of kept) add(version.content)
  }
  return ids
}

/**
 * The ids of the nodes a header or footer still shows: those of its working copy (`given.working` for one being saved)
 * and of its published version. A node is gone only when neither has it, so removing one in a draft keeps its styling
 * on the live site until it is published.
 */
export async function partShownIds(tx: DbOrTx, partId: string, given: { working?: unknown } = {}): Promise<Set<string>> {
  const ids = new Set<string>()
  const [row] = await tx.select({ content: websiteParts.content, publishedVersionId: websiteParts.publishedVersionId }).from(websiteParts).where(eq(websiteParts.id, partId))
  if ('working' in given) idsIn(asNodeTree(given.working).nodes, ids)
  else if (row) idsIn(asNodeTree(row.content).nodes, ids)
  if (row?.publishedVersionId) {
    const [published] = await tx.select({ content: websitePartsVersions.content }).from(websitePartsVersions).where(eq(websitePartsVersions.id, row.publishedVersionId))
    if (published) idsIn(asNodeTree(published.content).nodes, ids)
  }
  return ids
}

/** Where local styles are kept: a page's, or a header's or footer's, by the column that names the tree. */
interface StylesSide {
  working: typeof websiteLocalStyles | typeof websitePartStyles
  published: typeof websitePublishedLocalStyles | typeof websitePublishedPartStyles
  column: AnyPgColumn
  publishedColumn: AnyPgColumn
}

const PAGE_STYLES: StylesSide = { working: websiteLocalStyles, published: websitePublishedLocalStyles, column: websiteLocalStyles.treeId, publishedColumn: websitePublishedLocalStyles.treeId }
const PART_STYLES: StylesSide = { working: websitePartStyles, published: websitePublishedPartStyles, column: websitePartStyles.part, publishedColumn: websitePublishedPartStyles.part }

/**
 * The ids of `tree`'s nodes that have local styles, as a published tree carries them: those its last publish put
 * live, or with `working` those being edited.
 */
async function styledNodesOf(db: DbOrTx, side: StylesSide, id: string, tree: unknown, working: boolean): Promise<string[]> {
  const table = working ? side.working : side.published
  const rows = await db.select({ nodeId: table.nodeId }).from(table).where(eq((working ? side.column : side.publishedColumn), id))
  if (!rows.length) return []
  const shown = idsIn(asNodeTree(tree).nodes, new Set<string>())
  return rows.map(row => row.nodeId).filter(nodeId => shown.has(nodeId)).sort()
}

/**
 * The ids of a header's or footer's nodes that have local styles, by its tree id `part-<id>`, as a published part
 * carries them: those its last publish put live, or with `working` those being edited (`localStyledNodes`).
 */
export const partStyledNodes = (db: DbOrTx, partId: string, tree: unknown, working = false): Promise<string[]> => styledNodesOf(db, PART_STYLES, partId, tree, working)

/** A JSON value as text with its keys in order, so two copies compare equal whatever order they were stored in. */
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) =>
  item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item)

/**
 * Refuses (VALIDATION) a change to the local styles of a node whose `styles` lock its page's working copy holds (C6),
 * for someone who isn't a designer: `local` is every local style as it will be stored.
 */
async function assertStyleLocksKept(tx: DbOrTx, local: Record<string, Record<string, unknown>>): Promise<void> {
  // By tree id: a page's id, or `part-<id>` for a header or footer.
  const locked = new Map<string, string[]>()
  const lockedIn = (treeId: string, content: unknown) => {
    const nodes: string[] = []
    walkNodes(asNodeTree(content), (node) => {
      if (node.locks?.styles) nodes.push(node.id)
    })
    if (nodes.length) locked.set(treeId, nodes)
  }
  for (const row of await tx.select({ id: websitePages.id, content: websitePages.content }).from(websitePages)) lockedIn(row.id, row.content)
  for (const row of await tx.select({ id: websiteParts.id, content: websiteParts.content }).from(websiteParts)) lockedIn(`${PART_TREE}${row.id}`, row.content)
  if (!locked.size) return
  const pageIds = [...locked.keys()].filter(tree => !tree.startsWith(PART_TREE))
  const partIds = [...locked.keys()].filter(tree => tree.startsWith(PART_TREE)).map(tree => tree.slice(PART_TREE.length))
  const stored = [
    ...(pageIds.length ? await tx.select().from(websiteLocalStyles).where(inArray(websiteLocalStyles.treeId, pageIds)) : []),
    ...(partIds.length ? (await tx.select().from(websitePartStyles).where(inArray(websitePartStyles.part, partIds))).map(row => ({ treeId: `${PART_TREE}${row.part}`, nodeId: row.nodeId, style: row.style })) : [])
  ]
  const before = new Map(stored.map(row => [`${row.treeId}/${row.nodeId}`, canonical(row.style)]))
  const issues = [...locked].flatMap(([pageId, nodes]) => nodes
    .filter(nodeId => (before.get(`${pageId}/${nodeId}`) ?? null) !== (local[pageId]?.[nodeId] === undefined ? null : canonical(local[pageId]![nodeId])))
    .map(nodeId => ({ path: `local.${pageId}.${nodeId}`, message: 'This element\'s styles are locked: only a designer changes them' })))
  if (issues.length) throw validation('Invalid styles', issues)
}

/** Every stored interaction of the site, by tree id (editor plan C7). */
async function allInteractions(db: DbOrTx): Promise<SiteInteractions> {
  const trees: Record<string, Interaction[]> = {}
  for (const row of await db.select().from(websitePageInteractions)) trees[row.pageId] = row.interactions as Interaction[]
  for (const row of await db.select().from(websiteComponentInteractions)) trees[`${COMPONENT_TREE}${row.component}`] = row.interactions as Interaction[]
  for (const row of await db.select().from(websitePartInteractions)) trees[`${PART_TREE}${row.part}`] = row.interactions as Interaction[]
  return { version: INTERACTIONS_VERSION, trees }
}

/** The local styles of `pageId` whose nodes are gone (`styleReferences`), of those named. */
function orphansOf(pageId: string, nodes: readonly string[], shown: ReadonlySet<string>): string[] {
  if (!nodes.length) return []
  const sheet: StyleSheet = { ...emptyStyleSheet(), local: { [pageId]: Object.fromEntries(nodes.map(node => [node, { rules: [] }])) } }
  return styleReferences(sheet, { classes: [], trees: [{ treeId: pageId, nodeIds: [...shown] }] }).orphanLocalStyles.map(orphan => orphan.nodeId)
}

/** Removes the stored local styles of a page's nodes that are gone, in `tx`. */
async function removeOrphanStyles(tx: DbOrTx, pageId: string, shown: ReadonlySet<string>): Promise<void> {
  const stored = await tx.select({ nodeId: websiteLocalStyles.nodeId }).from(websiteLocalStyles).where(eq(websiteLocalStyles.treeId, pageId))
  const orphans = orphansOf(pageId, stored.map(row => row.nodeId), shown)
  if (orphans.length) await tx.delete(websiteLocalStyles).where(and(eq(websiteLocalStyles.treeId, pageId), inArray(websiteLocalStyles.nodeId, orphans)))
}

/**
 * Saving a page: the local styles of its nodes that are gone go, in the save's transaction (the manifest's save check
 * for `website-pages`), as `styleReferences` finds them. Gone means in neither the version being saved, the published
 * one nor one waiting to be published (`shownNodeIds`), so a draft never takes styling off the live site or off a
 * version a release, a schedule or a review is about to put live. A new page has none yet.
 */
export const localStylesSaveCheck: SaveCheck = async (tx, { id, data }) => {
  if (!id) return []
  await removeOrphanStyles(tx, id, await shownNodeIds(tx, id, { working: data.content }))
  return []
}

/**
 * Saving a header or footer: the local styles of its nodes that are gone go, in the save's transaction, as a page's do
 * (`localStylesSaveCheck`): gone means in neither the working copy being saved nor the published version
 * (`partShownIds`), so a new node given a removed node's id never gets them back.
 */
export const partLocalStylesSaveCheck: SaveCheck = async (tx, { id, data }) => {
  if (!id) return []
  const shown = await partShownIds(tx, id, { working: data.content })
  const stored = await tx.select({ nodeId: websitePartStyles.nodeId }).from(websitePartStyles).where(eq(websitePartStyles.part, id))
  const orphans = orphansOf(`${PART_TREE}${id}`, stored.map(row => row.nodeId), shown)
  if (orphans.length) await tx.delete(websitePartStyles).where(and(eq(websitePartStyles.part, id), inArray(websitePartStyles.nodeId, orphans)))
  return []
}

/**
 * Publishing a page compiles the site's styles (`compileStyles`, decision 0015), in the publish's transaction: styles
 * that don't compile refuse the publish with their issues, and the CSS it gives is kept for the site. First the local
 * styles of the page's nodes that are in neither the version being published, its working copy nor a version waiting
 * to be published go. Background images
 * resolve to the media library's addresses, read as the module (its `uses` has `media.read`), so a publisher who may
 * not read the media library still gets them. It locks the styles' row before it reads the sheet (W8), so the CSS
 * kept is compiled from the sheet as it is, never from one a save replaced while it compiled; it runs last of the
 * page's checks, after the accessibility check's slow work (its precheck), so publishes wait on each other only for
 * the compile.
 */
const compileStylesCheckOf = (side: StylesSide, design: (id: string) => { page: string } | { part: string }, prune: boolean): PublishCheck => async (tx, { id, data }, ctx) => {
  await lockStyleSheet(tx)
  if (prune) await removeOrphanStyles(tx, id, await shownNodeIds(tx, id, { published: data.content }))
  // Its own styles go live with a version that carries their mark; an older one keeps those it last published (U1).
  if (await designIsCurrent(tx, design(id), data)) {
    const rows = await tx.select().from(side.working).where(eq(side.column, id))
    await tx.delete(side.published).where(eq(side.publishedColumn, id))
    if (rows.length) await tx.insert(side.published).values(rows as (typeof side.published.$inferInsert)[])
  }
  return compileInto(tx, ctx, { kind: 'page' in design(id) ? 'page' : 'part', id, tree: data.content })
}

export const compileStylesPublishCheck = compileStylesCheckOf(PAGE_STYLES, page => ({ page }), true)

/** Publishing a header or footer: as a page's (`compileStylesPublishCheck`), with its own styles. */
export const partCompileStylesPublishCheck = compileStylesCheckOf(PART_STYLES, part => ({ part }), false)

/** Compiles the published sheet and keeps its CSS for the site; the issues when it doesn't compile. */
/** Where the fold rules start in the compiled CSS: the rest is the compiler's, kept as it is when only they change. */
const FOLD_RULES = '/*shade:navigation-folds*/'

/**
 * Where navigations fold (`foldAt`), which render.css can't know, after `FOLD_RULES`: only at the breakpoints the
 * site's live navigations name (with `publishing`'s tree in place of what it last published).
 */
async function foldRules(tx: DbOrTx, sheet: StyleSheet, publishing?: Publishing): Promise<string> {
  const folds = await usedFolds(tx, { publishing })
  return FOLD_RULES + navigationFoldCss(sheet.breakpoints.filter(breakpoint => folds.has(breakpoint.id)), sheet.base)
}

/**
 * Writes the fold rules again, and nothing else of the compiled CSS, after a component's fold changed: a component is
 * live once saved, but the rest of the styles go live only with a publish. Nothing before the styles first compiled.
 * The styles' row is locked first, as for a publish (W8).
 */
export async function refreshFoldRules(tx: DbOrTx): Promise<void> {
  await lockStyleSheet(tx)
  const [row] = await tx.select({ css: websiteStyles.compiledCss }).from(websiteStyles).where(eq(websiteStyles.id, ROW_ID))
  if (row?.css == null) return
  const compiledCss = row.css.split(FOLD_RULES)[0]! + await foldRules(tx, await readStyleSheet(tx, true))
  await tx.update(websiteStyles).set({ compiledCss }).where(eq(websiteStyles.id, ROW_ID))
}

async function compileInto(tx: DbOrTx, ctx: ServiceContext, publishing: Publishing): Promise<{ path: string, message: string }[]> {
  const sheet = await readStyleSheet(tx, true)
  const imageIds = new Set<string>()
  JSON.stringify(sheet, (key, value: unknown) => {
    if (key === 'mediaId' && typeof value === 'string') imageIds.add(value)
    return value
  })
  const media = imageIds.size ? await getPublicMediaById(actAsModule(withDb(ctx, tx)), [...imageIds]) : {}
  // The theme's variables are left out: the site writes them once, from the published theme (`themeToCss`).
  const result = compileStyles(sheet, { resolveMedia: id => (media as Record<string, { url: string }>)[id]?.url ?? null, omitCollections: [THEME_COLLECTION] })
  if (!result.ok) return result.issues.slice(0, 20).map(issue => ({ path: `styles.${issue.path}`, message: `The site's styles don't compile: ${issue.message}` }))
  const compiledCss = result.css + await foldRules(tx, sheet, publishing)
  await tx.insert(websiteStyles).values({ id: ROW_ID, sheet: emptyStyleSheet(), compiledCss, compiledAt: new Date() })
    .onConflictDoUpdate({ target: websiteStyles.id, set: { compiledCss, compiledAt: new Date() } })
  return []
}

/**
 * The ids of `tree`'s nodes that have local styles, by the page's id as their tree id: what a published page carries
 * (`localStyles`), so the renderer marks them for the compiled CSS: those its last publish put live, or with `working`
 * (a preview, the editor's canvas) those being edited.
 */
export const localStyledNodes = (db: DbOrTx, pageId: string, tree: unknown, working = false): Promise<string[]> => styledNodesOf(db, PAGE_STYLES, pageId, tree, working)

/** The CSS the last publish compiled, without the theme's variables, for the read API (`/styles.css`). */
export async function compiledStylesCss(db: DbOrTx): Promise<string> {
  const [row] = await db.select({ css: websiteStyles.compiledCss }).from(websiteStyles).where(eq(websiteStyles.id, ROW_ID))
  return row?.css ?? ''
}
