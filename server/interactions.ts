import { eq, inArray } from 'drizzle-orm'
import {
  assertCan,
  notFound,
  recordAudit,
  SYSTEM_ACTOR_ID,
  validation,
  type DbOrTx,
  type PublishCheck,
  type SaveCheck,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import {
  INTERACTIONS_VERSION,
  interactionLookup,
  interactionReferences,
  pageInteractions,
  validateTreeInteractions,
  type Interaction,
  type PageInteractions,
  type SiteInteractions
} from '@shadestack/interactions'
import { NodeTree, type InteractionInfo } from '@shadestack/tree'
import { websitePages } from './collections.generated.sql'
import { componentsForTree } from './components'
import { readStyleSheet, shownNodeIds } from './styles'
import { websiteComponentInteractions, websiteComponents, websitePageInteractions, websitePublishedInteractions } from './website.sql'

/*
 * The site's interactions (decision 0015, editor plan C7), kept beside the trees as their local styles are: a page's by
 * its id, a component's under `component-<name>`. Every one is checked with `validateTreeInteractions` against the
 * tree it is in and the site's styles before it is stored.
 * - Saving a tree's interactions is a designer's: `website.styles.update`, and for a page `website.pages.design`
 *   (decision 0022), for a component `website.components.manage`. The editor saves them before the page, against the
 *   draft tree it sends, so a page's island may play an interaction the same save adds; the page's save then removes
 *   those that name nodes no version of the page shows (`interactionsSaveCheck`).
 * - Publishing a page keeps what `pageInteractions` makes of its interactions and its components' (those whose nodes
 *   the published version has), for the site (`interactionsPublishCheck`).
 * - Saving styles that remove a breakpoint or colour variable an interaction uses is refused (styles.ts).
 */

const COMPONENT_TREE = 'component-'

const userIdOf = (ctx: ServiceContext) => (ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null)

/** A tree id as a page's id or a component's name. */
function treeOf(treeId: string): { page: string } | { component: string } {
  return treeId.startsWith(COMPONENT_TREE) ? { component: treeId.slice(COMPONENT_TREE.length) } : { page: treeId }
}

const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

/** The stored interactions of the trees named (pages by id, components by `component-<name>`). */
export async function readInteractions(db: DbOrTx, treeIds: readonly string[]): Promise<SiteInteractions> {
  const pages = treeIds.filter(id => !id.startsWith(COMPONENT_TREE) && isUuid(id))
  const components = treeIds.filter(id => id.startsWith(COMPONENT_TREE)).map(id => id.slice(COMPONENT_TREE.length))
  const trees: Record<string, Interaction[]> = {}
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

/** The tree stored for `treeId`: a page's working copy, a component's tree. NOT_FOUND when there is none. */
async function storedTree(db: DbOrTx, treeId: string): Promise<NodeTree> {
  const tree = treeOf(treeId)
  if ('page' in tree) {
    const [row] = isUuid(tree.page) ? await db.select({ content: websitePages.content }).from(websitePages).where(eq(websitePages.id, tree.page)) : []
    if (!row) throw notFound('There is no such page')
    return row.content
  }
  const [row] = await db.select({ tree: websiteComponents.tree }).from(websiteComponents).where(eq(websiteComponents.name, tree.component))
  if (!row) throw notFound('There is no such component')
  return row.tree
}

/**
 * Replaces a tree's interactions with `input.interactions`, checked (`validateTreeInteractions`) against the site's
 * styles and the tree: the draft the editor sends (`input.tree`, read with the tree's schema), else the stored one.
 * Permission: `website.styles.update`, and a page's `website.pages.design` or a component's
 * `website.components.manage`. VALIDATION with the issues; NOT_FOUND for a tree the site doesn't have. Audited
 * `website.styles.update`.
 */
export async function saveTreeInteractions(ctx: ServiceContext, treeId: string, input: unknown): Promise<Interaction[]> {
  assertCan(ctx.actor, 'website.styles.update')
  const tree = treeOf(treeId)
  assertCan(ctx.actor, 'page' in tree ? 'website.pages.design' : 'website.components.manage')
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input as { interactions?: unknown, tree?: unknown } : {}
  return ctx.db.transaction(async (tx) => {
    const stored = await storedTree(tx, treeId)
    let against = stored
    if (body.tree !== undefined) {
      const parsed = NodeTree.safeParse(body.tree)
      if (!parsed.success) throw validation('Invalid interactions', [{ path: 'tree', message: 'Not a page\'s tree' }])
      against = parsed.data
    }
    const result = validateTreeInteractions(treeId, body.interactions ?? [], { trees: id => (id === treeId ? against : undefined), styles: await readStyleSheet(tx) })
    if (!result.ok) throw validation('Invalid interactions', result.issues.map(issue => ({ path: issue.path, message: issue.message })))
    const now = new Date()
    if ('page' in tree) {
      await tx.insert(websitePageInteractions).values({ pageId: tree.page, interactions: result.interactions, updatedBy: userIdOf(ctx), updatedAt: now })
        .onConflictDoUpdate({ target: websitePageInteractions.pageId, set: { interactions: result.interactions, updatedBy: userIdOf(ctx), updatedAt: now } })
    } else {
      await tx.insert(websiteComponentInteractions).values({ component: tree.component, interactions: result.interactions, updatedBy: userIdOf(ctx), updatedAt: now })
        .onConflictDoUpdate({ target: websiteComponentInteractions.component, set: { interactions: result.interactions, updatedBy: userIdOf(ctx), updatedAt: now } })
    }
    await recordAudit(tx, ctx, {
      action: 'website.styles.update',
      targetType: 'interactions',
      targetId: treeId,
      summary: `Changed the animations of ${'page' in tree ? 'a page' : `the component ${tree.component}`}`,
      meta: { interactions: result.interactions.length }
    })
    return result.interactions
  })
}

/** Keeps of `list` the interactions whose nodes are all in `shown`. */
const keptOf = (list: readonly Interaction[], shown: ReadonlySet<string>) => list.filter(interaction =>
  ('node' in interaction.trigger && interaction.trigger.node !== undefined ? [interaction.trigger.node] : []).concat(interaction.targets).every(node => shown.has(node)))

/**
 * Saving a page: its interactions that name nodes in neither the version being saved, the published one nor one
 * waiting to be published (`shownNodeIds`) go, in the save's transaction, so a new node given a removed node's id never
 * picks one up and a draft never takes motion off the live site.
 */
export const interactionsSaveCheck: SaveCheck = async (tx, { id, data }) => {
  if (!id) return []
  const [row] = await tx.select({ interactions: websitePageInteractions.interactions }).from(websitePageInteractions).where(eq(websitePageInteractions.pageId, id))
  if (!row) return []
  const list = row.interactions as Interaction[]
  const kept = keptOf(list, await shownNodeIds(tx, id, { working: data.content }))
  if (kept.length !== list.length) await tx.update(websitePageInteractions).set({ interactions: kept }).where(eq(websitePageInteractions.pageId, id))
  return []
}

/**
 * What a page shows of its interactions and its components' (`pageInteractions`): each tree's, without those that
 * name a node the tree doesn't have (`interactionReferences`). Null for none.
 */
export async function interactionsOfPage(db: DbOrTx, pageId: string, tree: NodeTree): Promise<PageInteractions | null> {
  const components = await componentsForTree(db, tree)
  const trees = new Map<string, NodeTree>([[pageId, tree], ...Object.entries(components).map(([name, component]) => [`${COMPONENT_TREE}${name}`, component.tree] as const)])
  const site = await readInteractions(db, [...trees.keys()])
  for (const [treeId, list] of Object.entries(site.trees)) {
    const broken = new Set(interactionReferences(site, treeId, trees.get(treeId)!).map(reference => reference.interaction))
    site.trees[treeId] = list.filter(interaction => !broken.has(interaction.id))
  }
  return pageInteractions(site, [...trees.keys()], await readStyleSheet(db))
}

/** Publishing a page keeps what its published version shows of its interactions, for the site; none: no row. */
export const interactionsPublishCheck: PublishCheck = async (tx, { id, data }) => {
  const page = await interactionsOfPage(tx, id, NodeTree.safeParse(data.content).data ?? { version: 2, nodes: [] } as NodeTree)
  if (!page) {
    await tx.delete(websitePublishedInteractions).where(eq(websitePublishedInteractions.pageId, id))
    return []
  }
  const now = new Date()
  await tx.insert(websitePublishedInteractions).values({ pageId: id, page, publishedAt: now })
    .onConflictDoUpdate({ target: websitePublishedInteractions.pageId, set: { page, publishedAt: now } })
  return []
}

/** The interactions a page's last publish kept, or null. */
export async function publishedInteractions(db: DbOrTx, pageId: string): Promise<unknown> {
  const [row] = await db.select({ page: websitePublishedInteractions.page }).from(websitePublishedInteractions).where(eq(websitePublishedInteractions.pageId, pageId))
  return row?.page ?? null
}

/**
 * What an island's `playInteraction` on page `entryId` may play (the manifest's `treeInteractions`): the page's own
 * `action` interactions (`interactionLookup`). A new page has none.
 */
export async function pageInteractionLookup(db: DbOrTx, entryId: string | null): Promise<(id: string) => false | InteractionInfo> {
  if (!entryId || !isUuid(entryId)) return () => false
  return interactionLookup(await readInteractions(db, [entryId]), entryId)
}
