import { eq, inArray } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import {
  assertCan,
  conflict,
  inTransaction,
  notFound,
  recordAudit,
  teamMemberIdOf,
  validation,
  type DbOrTx,
  type PublishCheck,
  type SaveCheck,
  type ServiceContext
} from '@shadestack/module-sdk/server'
import {
  INTERACTIONS_VERSION,
  interactionLookup,
  followsPointer,
  interactionReferences,
  pageInteractions,
  untrackedPointers,
  validateTreeInteractions,
  type Interaction,
  type PageInteractions,
  type SiteInteractions
} from '@shadestack/interactions'
import { emptyTree, NodeTree, type InteractionInfo } from '@shadestack/tree'
import { PAGES, PARTS } from '../shared/collections.ts'
import { websitePages, websiteParts } from './collections.generated.sql.ts'
import { componentChanged, componentsForTrees } from './components.ts'
import { designIsCurrent, markDesign } from './design.ts'
import { partShownIds, PART_TREE, readStyleSheet, shownNodeIds } from './styles.ts'
import {
  websiteComponentInteractions,
  websiteComponents,
  websitePageInteractions,
  websitePartInteractions,
  websitePublishedInteractions,
  websitePublishedPartInteractions
} from './website.sql.ts'

/*
 * The site's interactions (decision 0015, editor plan C7), kept beside the trees as their local styles are: a page's by
 * its id, a component's under `component-<name>`, a header's or footer's under `part-<id>`. Every one is checked with
 * `validateTreeInteractions` against the tree it is in and the site's styles before it is stored.
 * - Saving a tree's interactions is a designer's: `website.styles.update`, and for a page or a header or footer
 *   `website.pages.design` (decision website:0003), for a component `website.components.manage`. The editor saves them before
 *   the page, against the draft tree it sends, so a page's island may play an interaction the same save adds (the page's
 *   own check needs it stored); they carry the version the editor started from, so a page saved by someone else
 *   meanwhile is a CONFLICT before anything is stored; the
 *   page's save then removes those that name nodes no version of the page shows (`interactionsSaveCheck`, and
 *   `partInteractionsSaveCheck` for a header or footer).
 * - Publishing a page keeps what `pageInteractions` makes of its interactions and its components' (those whose nodes
 *   the published version has), for the site (`interactionsPublishCheck`); publishing a header or footer the same of
 *   its own (`partInteractionsPublishCheck`), which every page showing it carries.
 * - Saving styles that remove a breakpoint or colour variable an interaction uses is refused (styles.ts).
 */

const COMPONENT_TREE = 'component-'

/** A tree id as a page's id, a component's name or a header's or footer's id. */
function treeOf(treeId: string): { page: string } | { component: string } | { part: string } {
  if (treeId.startsWith(COMPONENT_TREE)) return { component: treeId.slice(COMPONENT_TREE.length) }
  return treeId.startsWith(PART_TREE) ? { part: treeId.slice(PART_TREE.length) } : { page: treeId }
}

const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

/** The stored interactions of the trees named (pages by id, components by `component-<name>`, parts by `part-<id>`). */
export async function readInteractions(db: DbOrTx, treeIds: readonly string[]): Promise<SiteInteractions> {
  const pages = treeIds.filter(id => isUuid(id))
  const components = treeIds.filter(id => id.startsWith(COMPONENT_TREE)).map(id => id.slice(COMPONENT_TREE.length))
  const parts = treeIds.filter(id => id.startsWith(PART_TREE)).map(id => id.slice(PART_TREE.length)).filter(isUuid)
  const trees: Record<string, Interaction[]> = {}
  if (parts.length) {
    for (const row of await db.select().from(websitePartInteractions).where(inArray(websitePartInteractions.part, parts))) trees[`${PART_TREE}${row.part}`] = row.interactions as Interaction[]
  }
  if (pages.length) {
    for (const row of await db.select().from(websitePageInteractions).where(inArray(websitePageInteractions.pageId, pages))) trees[row.pageId] = row.interactions as Interaction[]
  }
  if (components.length) {
    for (const row of await db.select().from(websiteComponentInteractions).where(inArray(websiteComponentInteractions.component, components))) trees[`${COMPONENT_TREE}${row.component}`] = row.interactions as Interaction[]
  }
  return { version: INTERACTIONS_VERSION, trees }
}

/** A tree's interactions. Permission `website.styles.read`; NOT_FOUND for a tree the site doesn't have. */
export async function getTreeInteractions(ctx: ServiceContext, treeId: string): Promise<Interaction[]> {
  assertCan(ctx.actor, 'website.styles.read')
  await storedTree(ctx.db, treeId)
  return (await readInteractions(ctx.db, [treeId])).trees[treeId] ?? []
}

/**
 * The tree stored for `treeId` (a page's or part's working copy, a component's tree) with its revision: the latest
 * version of a page or part, a component's `updatedAt`. NOT_FOUND when there is none. `lock`: its row is read `FOR
 * UPDATE`, as a save of the page or part (core's) and a change of the component take it (W2, W3), so the revision is
 * current and a save running at that moment is waited for.
 */
async function storedTree(db: DbOrTx, treeId: string, lock = false): Promise<{ tree: NodeTree, revision: string | null }> {
  const tree = treeOf(treeId)
  if ('part' in tree) {
    const query = db.select({ content: websiteParts.content, latest: websiteParts.latestVersionId }).from(websiteParts).where(eq(websiteParts.id, tree.part))
    const [row] = isUuid(tree.part) ? await (lock ? query.for('update') : query) : []
    if (!row) throw notFound('There is no such header or footer')
    return { tree: row.content ?? emptyTree(), revision: row.latest }
  }
  if ('page' in tree) {
    const query = db.select({ content: websitePages.content, latest: websitePages.latestVersionId }).from(websitePages).where(eq(websitePages.id, tree.page))
    const [row] = isUuid(tree.page) ? await (lock ? query.for('update') : query) : []
    if (!row) throw notFound('There is no such page')
    return { tree: row.content ?? emptyTree(), revision: row.latest }
  }
  const query = db.select({ tree: websiteComponents.tree, updatedAt: websiteComponents.updatedAt }).from(websiteComponents).where(eq(websiteComponents.name, tree.component))
  const [row] = await (lock ? query.for('update') : query)
  if (!row) throw notFound('There is no such component')
  return { tree: row.tree, revision: row.updatedAt.toISOString() }
}

/**
 * Replaces a tree's interactions with `input.interactions`, checked (`validateTreeInteractions`) against the site's
 * styles and the tree: the draft the editor sends (`input.tree`, read with the tree's schema), else the stored one.
 * Permission: `website.styles.update`, and a page's or part's `website.pages.design` (with the update action of its
 * collection) or a component's `website.components.manage`. VALIDATION with the issues; NOT_FOUND for a tree the site doesn't have. Audited
 * `website.styles.update`. With `input.baseVersionId` (the page's or part's latest version the editor started from;
 * null for none), CONFLICT when someone saved another since, so a save the page's own save would refuse stores nothing;
 * with a component's `input.revision` (its `updatedAt` as read), CONFLICT (`website.errors.componentChanged`) when
 * someone changed the component since. The page's, part's or component's row is locked first (W2, W3): a save of it
 * running at that moment is waited for and then seen, and its tidying of the animations sees these. A page's or part's
 * changed animations save a new version of it with their mark (`markDesign`), so they go live only with it (WS-AI U1).
 */
export async function saveTreeInteractions(ctx: ServiceContext, treeId: string, input: unknown): Promise<Interaction[]> {
  assertCan(ctx.actor, 'website.styles.update')
  const tree = treeOf(treeId)
  assertCan(ctx.actor, 'component' in tree ? 'website.components.manage' : 'website.pages.design')
  // Animations go live with the next publish: whoever may not change the page or part itself may not change them.
  if ('page' in tree) assertCan(ctx.actor, `collections.${PAGES}.update`)
  if ('part' in tree) assertCan(ctx.actor, `collections.${PARTS}.update`)
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input as { interactions?: unknown, tree?: unknown, baseVersionId?: unknown, revision?: unknown } : {}
  if (body.baseVersionId !== undefined && body.baseVersionId !== null && typeof body.baseVersionId !== 'string') {
    throw validation('Invalid interactions', [{ path: 'baseVersionId', message: 'Not a version id' }])
  }
  if (body.revision !== undefined && typeof body.revision !== 'string') throw validation('Invalid interactions', [{ path: 'revision', message: 'Not a revision' }])
  return inTransaction(ctx, async (txCtx) => {
    const tx = txCtx.db
    const { tree: stored, revision } = await storedTree(tx, treeId, true)
    if (body.baseVersionId !== undefined && !('component' in tree) && revision !== body.baseVersionId) {
      throw conflict('The page was saved by someone else since you opened it: read it again before saving its animations')
    }
    if (body.revision !== undefined && 'component' in tree && revision !== body.revision) throw componentChanged()
    let against = stored
    if (body.tree !== undefined) {
      const parsed = NodeTree.safeParse(body.tree)
      if (!parsed.success) throw validation('Invalid interactions', [{ path: 'tree', message: 'Not a page\'s tree' }])
      against = parsed.data
    }
    const result = validateTreeInteractions(treeId, body.interactions ?? [], { trees: id => (id === treeId ? against : undefined), styles: await readStyleSheet(tx) })
    if (!result.ok) throw validation('Invalid interactions', result.issues.map(issue => ({ path: issue.path, message: issue.message })))
    const now = new Date()
    if ('part' in tree) {
      await tx.insert(websitePartInteractions).values({ part: tree.part, interactions: result.interactions, updatedBy: teamMemberIdOf(ctx), updatedAt: now })
        .onConflictDoUpdate({ target: websitePartInteractions.part, set: { interactions: result.interactions, updatedBy: teamMemberIdOf(ctx), updatedAt: now } })
    } else if ('page' in tree) {
      await tx.insert(websitePageInteractions).values({ pageId: tree.page, interactions: result.interactions, updatedBy: teamMemberIdOf(ctx), updatedAt: now })
        .onConflictDoUpdate({ target: websitePageInteractions.pageId, set: { interactions: result.interactions, updatedBy: teamMemberIdOf(ctx), updatedAt: now } })
    } else {
      await tx.insert(websiteComponentInteractions).values({ component: tree.component, interactions: result.interactions, updatedBy: teamMemberIdOf(ctx), updatedAt: now })
        .onConflictDoUpdate({ target: websiteComponentInteractions.component, set: { interactions: result.interactions, updatedBy: teamMemberIdOf(ctx), updatedAt: now } })
    }
    await recordAudit(tx, ctx, {
      action: 'website.styles.update',
      targetType: 'interactions',
      targetId: treeId,
      summary: `Changed the animations of ${'component' in tree ? `the component ${tree.component}` : 'part' in tree ? 'a header or footer' : 'a page'}`,
      meta: { interactions: result.interactions.length }
    })
    if (!('component' in tree)) await markDesign(txCtx, [tree], 'Changed its animations', body.tree === undefined ? undefined : against)
    return result.interactions
  })
}

/** Keeps of `list` the interactions whose nodes are all in `shown`. */
const keptOf = (list: readonly Interaction[], shown: ReadonlySet<string>) => list.filter(interaction =>
  ('node' in interaction.trigger && interaction.trigger.node !== undefined ? [interaction.trigger.node] : []).concat(followsPointer(interaction) ? [] : interaction.targets).every(node => shown.has(node)))

/**
 * What differs between a page's interactions and a header's or footer's: the tables and their key columns (`key` and
 * `publishedKey` name the property the id is stored under), the id the design mark is looked up by, the tree id the
 * interactions are read under and the nodes the tree still shows.
 */
interface InteractionsSide {
  table: typeof websitePageInteractions | typeof websitePartInteractions
  published: typeof websitePublishedInteractions | typeof websitePublishedPartInteractions
  key: 'pageId' | 'part'
  column: AnyPgColumn
  publishedColumn: AnyPgColumn
  design: (id: string) => { page: string } | { part: string }
  treeId: (id: string) => string
  shown: (tx: DbOrTx, id: string, given: { working?: unknown }) => Promise<Set<string>>
}

const PAGE_SIDE: InteractionsSide = {
  table: websitePageInteractions,
  published: websitePublishedInteractions,
  key: 'pageId',
  column: websitePageInteractions.pageId,
  publishedColumn: websitePublishedInteractions.pageId,
  design: page => ({ page }),
  treeId: id => id,
  shown: shownNodeIds
}

const PART_SIDE: InteractionsSide = {
  table: websitePartInteractions,
  published: websitePublishedPartInteractions,
  key: 'part',
  column: websitePartInteractions.part,
  publishedColumn: websitePublishedPartInteractions.part,
  design: part => ({ part }),
  treeId: id => `${PART_TREE}${id}`,
  shown: partShownIds
}

/**
 * A save: the interactions that name nodes in neither the version being saved, the published one nor one waiting to
 * be published (`shown`) go, in the save's transaction, so a new node given a removed node's id never picks one up and
 * a draft never takes motion off the live site.
 */
const saveCheckOf = (side: InteractionsSide): SaveCheck => async (tx, { id, data }) => {
  if (!id) return []
  // Locked: an animations' save that started before this one locked the page (W3) is committed by now, and seen.
  const [row] = await tx.select({ interactions: side.table.interactions }).from(side.table).where(eq(side.column, id)).for('update')
  if (!row) return []
  const list = row.interactions as Interaction[]
  const kept = keptOf(list, await side.shown(tx, id, { working: data.content }))
  if (kept.length !== list.length) await tx.update(side.table).set({ interactions: kept }).where(eq(side.column, id))
  return []
}

/** Saving a page, against the nodes its working copy, its published version and one waiting to be published show. */
export const interactionsSaveCheck = saveCheckOf(PAGE_SIDE)

/** A header's or footer's save: as a page's (`interactionsSaveCheck`), against the nodes its working copy and published version show. */
export const partInteractionsSaveCheck = saveCheckOf(PART_SIDE)

/**
 * What a page (or a header or footer, by its tree id `part-<id>`) shows of its interactions and its components'
 * (`pageInteractions`): each tree's, without those that name a node the tree doesn't have (`interactionReferences`).
 * Null for none.
 */
export async function interactionsOfPage(db: DbOrTx, pageId: string, tree: NodeTree): Promise<PageInteractions | null> {
  const { trees, site, styles } = await shownInteractions(db, pageId, tree)
  return pageInteractions(site, [...trees.keys()], styles)
}

/** A page's tree and its components' by tree id, their interactions without those that name a missing node, and the styles. */
async function shownInteractions(db: DbOrTx, pageId: string, tree: NodeTree) {
  const components = await componentsForTrees(db, [tree])
  const trees = new Map<string, NodeTree>([[pageId, tree], ...Object.entries(components).map(([name, component]) => [`${COMPONENT_TREE}${name}`, component.tree] as const)])
  const site = await readInteractions(db, [...trees.keys()])
  for (const [treeId, list] of Object.entries(site.trees)) {
    const broken = new Set(interactionReferences(site, treeId, trees.get(treeId)!).map(reference => reference.interaction))
    site.trees[treeId] = list.filter(interaction => !broken.has(interaction.id))
  }
  return { trees, site, styles: await readStyleSheet(db) }
}

/**
 * Gradients whose centre follows the pointer on a node no interaction follows the pointer over (nor one around it):
 * they would never move, so the publish is refused with where they are (`untrackedPointers`).
 */
function untrackedIssues(pageId: string, tree: NodeTree, { trees, site, styles }: Awaited<ReturnType<typeof shownInteractions>>): { path: string, message: string }[] {
  const component = (name: string) => {
    const treeId = `${COMPONENT_TREE}${name}`
    const found = trees.get(treeId)
    return found ? { treeId, tree: found } : undefined
  }
  return untrackedPointers(pageId, tree, site, styles, component).slice(0, 20).map(({ tree: treeId, node }) => ({
    path: `interactions.${treeId}.${node}`,
    message: `The element ${node}${treeId === pageId ? '' : ` (in ${treeId})`} has a light that follows the pointer, but the pointer isn't followed over it or an element around it, so it would never move: follow the pointer over it in the Motion tab, or give the gradient a fixed centre.`
  }))
}

/**
 * Publishing keeps what the published version shows of its interactions, for the site; none: no row. A version that
 * doesn't carry the current mark of its animations (an older one) keeps those last published (U1). A gradient that
 * follows the pointer where the pointer isn't followed refuses the publish.
 */
const publishCheckOf = (side: InteractionsSide): PublishCheck => async (tx, { id, data }) => {
  if (!await designIsCurrent(tx, side.design(id), data)) return []
  const tree = NodeTree.safeParse(data.content).data ?? { version: 2, nodes: [] } as NodeTree
  const treeId = side.treeId(id)
  const shown = await shownInteractions(tx, treeId, tree)
  const untracked = untrackedIssues(treeId, tree, shown)
  if (untracked.length) return untracked
  const page = pageInteractions(shown.site, [...shown.trees.keys()], shown.styles)
  if (!page) {
    await tx.delete(side.published).where(eq(side.publishedColumn, id))
    return []
  }
  const now = new Date()
  await tx.insert(side.published).values({ [side.key]: id, page, publishedAt: now } as typeof side.published.$inferInsert)
    .onConflictDoUpdate({ target: side.publishedColumn, set: { page, publishedAt: now } })
  return []
}

/** Publishing a page keeps what its published version shows of its interactions, for the site. */
export const interactionsPublishCheck = publishCheckOf(PAGE_SIDE)

/** Publishing a header or footer: as a page's (`interactionsPublishCheck`), kept for every page that shows it. */
export const partInteractionsPublishCheck = publishCheckOf(PART_SIDE)

const publishedOf = async (db: DbOrTx, side: InteractionsSide, id: string): Promise<unknown> => {
  const [row] = await db.select({ page: side.published.page }).from(side.published).where(eq(side.publishedColumn, id))
  return row?.page ?? null
}

/** The interactions a header's or footer's last publish kept, or null. */
export const publishedPartInteractions = (db: DbOrTx, partId: string): Promise<unknown> => publishedOf(db, PART_SIDE, partId)

/** The interactions a page's last publish kept, or null. */
export const publishedInteractions = (db: DbOrTx, pageId: string): Promise<unknown> => publishedOf(db, PAGE_SIDE, pageId)

/**
 * What an island's `playInteraction` on page `entryId` may play (the content check's, `server/trees.ts`): the page's own
 * `action` interactions (`interactionLookup`). A new page has none.
 */
export async function pageInteractionLookup(db: DbOrTx, entryId: string | null): Promise<(id: string) => false | InteractionInfo> {
  if (!entryId || !isUuid(entryId)) return () => false
  return interactionLookup(await readInteractions(db, [entryId]), entryId)
}

/** The same for a header's or footer's islands: its own `action` interactions, under `part-<id>`. */
export async function partInteractionLookup(db: DbOrTx, entryId: string | null): Promise<(id: string) => false | InteractionInfo> {
  if (!entryId || !isUuid(entryId)) return () => false
  return interactionLookup(await readInteractions(db, [`${PART_TREE}${entryId}`]), `${PART_TREE}${entryId}`)
}
