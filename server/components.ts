import { asc, eq, inArray, or, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import {
  assertCan,
  can,
  conflict,
  findMediaReferences,
  findVisitorRoute,
  findVisitorSocket,
  inTransaction,
  notFound,
  parseInput,
  readSiteSettings,
  recordAudit,
  teamMemberIdOf,
  validation,
  versionsAwaitingPublish,
  type DbOrTx,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import {
  asNodeTree,
  childLists,
  createNodeId,
  describeComponent,
  idsIn,
  insertNode,
  instancesIn,
  removeNode,
  TreeOperationError,
  validateComponent,
  walkNodes,
  type ComponentDefinition,
  type ComponentInterface,
  type ComponentLookup,
  type ComponentProperty,
  type JsonValue,
  type NodeTree,
  type TreeNode,
  WIDGETS,
  type WidgetName
} from '@shadestack/tree'
import { PAGES, PARTS, pages } from '../shared/collections.ts'
import { INTERACTIONS_VERSION, interactionReferences, type Interaction } from '@shadestack/interactions'
import { ComponentInput, ComponentKey, MakeComponentInput, type ComponentUse, type LibraryEntry } from '../shared/components.ts'
import { componentSelection, playedIn, splitInteractions } from '../shared/copying.ts'
import { saveTreeInteractions } from './interactions.ts'
import { websitePages, websitePagesVersions, websiteParts, websitePartsVersions } from './collections.generated.sql.ts'
import { websiteComponentInteractions, websiteComponents, websiteComponentStyles, type ComponentLabels } from './website.sql.ts'
import { treeTypes } from './bindings.ts'
import type { PublishedComponent } from '@shadestack/render/published'
import { assertComponentFolds, foldsChanged, foldsIn } from './navigation-folds.ts'
import { lockStyleSheet, refreshFoldRules } from './styles.ts'

/*
 * The component library (decision 0015: components are data; editor plan C5). A component is a node tree with typed
 * properties (`props.title` in its tree), slots (where an instance's own nodes go) and variants (classes and property
 * defaults for its top elements), by the name instances use. Pages and other components hold instances; the content
 * check (`server/trees.ts`), the publish check and the renderer read the library as it is now, so a
 * change shows on every page that uses the component once it is next built.
 *
 * Changing one never breaks a page: removing a property, slot or variant, or changing a property's type, is refused
 * while a page's draft or live version, or another component, uses it, and the refusal lists where. Admins manage the
 * library (`website.components.manage`); everyone who reads pages reads it.
 */

export type Row = typeof websiteComponents.$inferSelect

/** A record's entries by key: `jsonb` keeps no order, so the editor lists them alphabetically. */
const sorted = <T>(record: Readonly<Record<string, T>>): [string, T][] => Object.entries(record).sort(([a], [b]) => a.localeCompare(b))

export const entryOf = (row: Row): LibraryEntry => {
  const labels: ComponentLabels = row.labels ?? {}
  const props = Object.fromEntries(sorted(row.interface.props).map(([name, property]) => [name, { ...property, label: labels.props?.[name] ?? name }]))
  const slots = Object.fromEntries(sorted(row.interface.slots).map(([name, slot]) => [name, { label: labels.slots?.[name] ?? name, ...(slot.allow ? { allow: [...slot.allow] } : {}) }]))
  const variants = Object.fromEntries(sorted(row.variants ?? {}).map(([name, variant]) => [name, { label: labels.variants?.[name] ?? name, ...(variant.classes ? { classes: variant.classes } : {}) }]))
  return {
    name: row.name,
    label: row.label || row.name,
    tree: row.tree,
    props: props as LibraryEntry['props'],
    slots,
    variants,
    ...(row.defaultVariant ? { defaultVariant: row.defaultVariant } : {}),
    defaults: row.defaults as Record<string, JsonValue>,
    updatedAt: row.updatedAt.toISOString()
  }
}

// ─── the library as instances are checked and rendered against it ───────────────────────────────

/**
 * The library as it is now: its rows by name, and each component's full interface (`describeComponent` over its tree,
 * through the components it uses), described when first asked for: a page asks for the few it uses, not the whole
 * library (G2a, 19 November 2026). A component that places itself, or one it uses, gets no interface of its own beyond
 * what is stored: the tree check refuses the loop.
 */
async function libraryOf(db: DbOrTx): Promise<{ rows: Map<string, Row>, describe: ComponentLookup }> {
  const rows = new Map((await db.select().from(websiteComponents)).map(row => [row.name, row]))
  const described = new Map<string, ComponentInterface>()
  const describing = new Set<string>()
  const describe: ComponentLookup = (name) => {
    const row = rows.get(name)
    if (!row) return undefined
    const done = described.get(name)
    if (done) return done
    const own = { ...row.interface, variants: Object.keys(row.variants ?? {}) } as ComponentInterface
    if (describing.has(name)) return own
    describing.add(name)
    const full = { ...own, ...describeComponent(row.tree, { components: describe }) } as ComponentInterface
    describing.delete(name)
    described.set(name, full)
    return full
  }
  return { rows, describe }
}

/**
 * What the content check and the tree operations know of components: the library as it is now, and SHADE's
 * accessible widgets by their reserved `shade:` names (decision 0016).
 */
export async function componentLookup(db: DbOrTx): Promise<ComponentLookup> {
  const library = await libraryOf(db)
  return name => name.startsWith('shade:') ? WIDGETS[name as WidgetName] : library.describe(name)
}

/**
 * The library components `trees` use, those they use included, as a published page gives them to the renderer, with
 * their nodes that have local styles: one read of the library for a page and its header and footer. `all`: the whole
 * library (the editor's canvas, where any may be added).
 */
export async function componentsForTrees(db: DbOrTx, trees: readonly NodeTree[], all = false): Promise<Record<string, PublishedComponent>> {
  const library = await libraryOf(db)
  const wanted = new Set<string>(all ? library.rows.keys() : [])
  const stack = trees.flatMap(tree => [...instancesIn(tree.nodes)])
  while (stack.length) {
    const name = stack.pop()!
    if (wanted.has(name) || !library.rows.has(name)) continue
    wanted.add(name)
    stack.push(...instancesIn(library.rows.get(name)!.tree.nodes))
  }
  if (!wanted.size) return {}
  const styled = await db.select({ component: websiteComponentStyles.component, nodeId: websiteComponentStyles.nodeId }).from(websiteComponentStyles).where(inArray(websiteComponentStyles.component, [...wanted]))
  const out: Record<string, PublishedComponent> = {}
  for (const name of [...wanted].sort()) {
    const row = library.rows.get(name)!
    const ui = library.describe(name)!
    out[name] = {
      tree: row.tree,
      interface: { ...ui },
      defaults: row.defaults,
      variants: row.variants ?? {},
      ...(row.defaultVariant ? { defaultVariant: row.defaultVariant } : {}),
      localStyles: styled.filter(style => style.component === name).map(style => style.nodeId).sort()
    }
  }
  return out
}

/** The media library images the components' trees use (their `src` and the like), for a page's media. */
export function componentMedia(components: Readonly<Record<string, PublishedComponent>>): string[] {
  return Object.values(components).flatMap(component => findMediaReferences(component.tree).map(ref => ref.mediaId))
}

// ─── reading ─────────────────────────────────────────────────────────────────────────────────────

/** Every component, by name. Permission `website.components.read`. */
export async function listComponents(ctx: ServiceContext): Promise<LibraryEntry[]> {
  assertCan(ctx.actor, 'website.components.read')
  const rows = await ctx.db.select().from(websiteComponents).orderBy(asc(websiteComponents.name))
  return rows.map(entryOf)
}

/** One component. Permission `website.components.read`; NOT_FOUND. */
export async function getComponent(ctx: ServiceContext, name: string): Promise<LibraryEntry> {
  assertCan(ctx.actor, 'website.components.read')
  const [row] = await ctx.db.select().from(websiteComponents).where(eq(websiteComponents.name, name))
  if (!row) throw notFound('There is no such component')
  return entryOf(row)
}

/** What of a component the instances of it in `nodes` set: properties, slots and variants. */
function usesIn(nodes: readonly TreeNode[], name: string): Pick<ComponentUse, 'props' | 'slots' | 'variants'> | null {
  const props = new Set<string>()
  const slots = new Set<string>()
  const variants = new Set<string>()
  let found = false
  const stack = [...nodes]
  while (stack.length) {
    const node = stack.pop()!
    if (node.type === 'component' && node.component === name) {
      found = true
      for (const prop of Object.keys(node.props ?? {})) props.add(prop)
      for (const [slot, content] of Object.entries(node.slots ?? {})) if (content.length) slots.add(slot)
      if (node.variant) variants.add(node.variant)
    }
    for (const [, children] of childLists(node)) stack.push(...children)
  }
  return found ? { props: [...props].sort(), slots: [...slots].sort(), variants: [...variants].sort() } : null
}

/**
 * Where component `name` is used: every page and every header or footer whose working copy, live version or a version
 * waiting to be published holds an instance of it (decision 0008), and every other component whose tree does, with
 * what each sets.
 */
export async function componentUses(db: DbOrTx, name: string): Promise<ComponentUse[]> {
  const needle = `%"component": "${name}"%`
  const compact = `%"component":"${name}"%`
  const holds = (column: AnyPgColumn) => or(sql`${column}::text like ${needle}`, sql`${column}::text like ${compact}`)
  const [livePages, pageVersions, liveParts, partVersions, components] = await Promise.all([
    db.select({ id: websitePages.id, title: websitePages.title, content: websitePages.content }).from(websitePages).where(holds(websitePages.content)),
    db.select({ id: websitePagesVersions.parentId, versionId: websitePagesVersions.id, title: websitePagesVersions.title, content: websitePagesVersions.content, current: sql<boolean>`${websitePages.latestVersionId} = ${websitePagesVersions.id} or ${websitePages.publishedVersionId} = ${websitePagesVersions.id}` })
      .from(websitePagesVersions)
      .innerJoin(websitePages, eq(websitePages.id, websitePagesVersions.parentId))
      .where(holds(websitePagesVersions.content)),
    db.select({ id: websiteParts.id, title: websiteParts.title, content: websiteParts.content }).from(websiteParts).where(holds(websiteParts.content)),
    db.select({ id: websitePartsVersions.parentId, versionId: websitePartsVersions.id, title: websitePartsVersions.title, content: websitePartsVersions.content, current: sql<boolean>`${websiteParts.latestVersionId} = ${websitePartsVersions.id} or ${websiteParts.publishedVersionId} = ${websitePartsVersions.id}` })
      .from(websitePartsVersions)
      .innerJoin(websiteParts, eq(websiteParts.id, websitePartsVersions.parentId))
      .where(holds(websitePartsVersions.content)),
    db.select().from(websiteComponents).where(holds(websiteComponents.tree as never))
  ])
  // An older version counts only while a release, a schedule or a review holds it to publish.
  const waitingOf = new Map<string, Promise<string[]>>()
  const kept = async <T extends { id: string, versionId: string, current: boolean | null }>(collection: string, versions: T[]): Promise<T[]> => {
    const result: T[] = []
    for (const version of versions) {
      if (!version.current) {
        const key = `${collection}:${version.id}`
        if (!waitingOf.has(key)) waitingOf.set(key, versionsAwaitingPublish(db, collection, version.id))
        if (!(await waitingOf.get(key)!).includes(version.versionId.toLowerCase())) continue
      }
      result.push(version)
    }
    return result
  }
  const uses = new Map<string, ComponentUse>()
  const add = (kind: 'page' | 'part', row: { id: string, title: string | null, content: NodeTree | null }) => {
    const found = usesIn(row.content?.nodes ?? [], name)
    if (!found) return
    const key = `${kind}-${row.id}`
    const known = uses.get(key)
    uses.set(key, known
      ? { ...known, props: [...new Set([...known.props, ...found.props])].sort(), slots: [...new Set([...known.slots, ...found.slots])].sort(), variants: [...new Set([...known.variants, ...found.variants])].sort() }
      : { kind, id: row.id, label: row.title ?? '', ...found })
  }
  for (const row of [...livePages, ...await kept(PAGES, pageVersions)]) add('page', row)
  for (const row of [...liveParts, ...await kept(PARTS, partVersions)]) add('part', row)
  const others = components.filter(row => row.name !== name).flatMap((row) => {
    const found = usesIn(row.tree.nodes, name)
    return found ? [{ kind: 'component' as const, id: row.name, label: row.label || row.name, ...found }] : []
  })
  return [...uses.values(), ...others]
}

// ─── changing ────────────────────────────────────────────────────────────────────────────────────


/**
 * Which raw HTML embeds a component's tree may hold (editor plan rule 1): any for whoever may manage embeds
 * (`website.embeds.manage`); for anyone else, only those it held already (`stored`), unchanged.
 */
function embedRule(ctx: ServiceContext, stored: NodeTree | null): 'any' | ReadonlyMap<string, string> {
  if (can(ctx.actor, 'website.embeds.manage')) return 'any'
  const kept = new Map<string, string>()
  if (stored) walkNodes(stored, (node) => {
    if (node.type === 'embed') kept.set(node.id, node.html)
  })
  return kept
}

/**
 * Checks `input` as component `name` with the tree's `validateComponent` (its properties, defaults, variants, tree and
 * slots), given what the site holds (its languages, the library's other components, the plugins' visitor routes and
 * the data sources' types), and the embeds `embeds` lets it hold. Returns the tree as checked.
 */
export async function checkedTree(db: DbOrTx, name: string, input: ComponentInput, embeds: 'any' | ReadonlyMap<string, string>): Promise<NodeTree> {
  const library = await componentLookup(db)
  const { languages } = await readSiteSettings(db)
  const checked = validateComponent(definitionOf(input), {
    name,
    languages: { default: languages.default, others: languages.others.map(other => other.code) },
    components: library,
    embeds: true,
    // Its client islands call plugins' visitor routes that are on, and keep what those say they answer.
    visitorRoutes: findVisitorRoute,
    visitorSockets: findVisitorSocket,
    types: treeTypes(pages.fields)
  })
  const issues = checked.ok ? [] : [...checked.issues]
  if (checked.ok && embeds !== 'any') {
    walkNodes(checked.tree, (node) => {
      if (node.type === 'embed' && embeds.get(node.id) !== node.html) issues.push({ path: 'tree', message: 'Only someone who may embed HTML adds or changes an embed' })
    })
  }
  if (!checked.ok || issues.length) throw validation('Invalid component', issues)
  await assertComponentFolds(db, checked.tree)
  return checked.tree
}

/** A component as the website keeps it, without its labels: the tree's `ComponentDefinition`. */
export function definitionOf(input: ComponentInput): ComponentDefinition {
  return {
    tree: input.tree,
    props: Object.fromEntries(Object.entries(input.props).map(([prop, { label: _label, ...property }]) => [prop, property])) as Record<string, ComponentProperty>,
    slots: Object.fromEntries(Object.entries(input.slots).map(([slot, { label: _label, ...rest }]) => [slot, rest])),
    variants: Object.fromEntries(Object.entries(input.variants).map(([variant, { label: _label, ...rest }]) => [variant, rest])),
    ...(input.defaultVariant ? { defaultVariant: input.defaultVariant } : {}),
    defaults: input.defaults as Record<string, JsonValue>
  }
}

/** The row's columns for `input`. */
export function columnsOf(input: ComponentInput, tree: NodeTree) {
  const props: Record<string, ComponentProperty> = Object.fromEntries(Object.entries(input.props).map(([name, { label: _label, ...property }]) => [name, property]))
  const slots: Record<string, { allow?: string[] }> = Object.fromEntries(Object.entries(input.slots).map(([name, slot]) => [name, slot.allow ? { allow: slot.allow } : {}]))
  return {
    label: input.label,
    tree,
    interface: { props, slots, variants: Object.keys(input.variants) },
    defaults: input.defaults,
    variants: Object.fromEntries(Object.entries(input.variants).map(([name, variant]) => [name, variant.classes ? { classes: variant.classes } : {}])),
    defaultVariant: input.defaultVariant ?? null,
    labels: {
      props: Object.fromEntries(Object.entries(input.props).map(([name, property]) => [name, property.label])),
      slots: Object.fromEntries(Object.entries(input.slots).map(([name, slot]) => [name, slot.label])),
      variants: Object.fromEntries(Object.entries(input.variants).map(([name, variant]) => [name, variant.label]))
    }
  }
}

/** A refusal that names where a component is used. */
function stillUsed(message: string, uses: readonly ComponentUse[]) {
  return conflict(`${message}: ${uses.map(use => `${use.kind === 'page' ? 'the page' : use.kind === 'part' ? 'the header or footer' : 'the component'} ${use.label || use.id}`).join(', ')}`)
}

/** Makes a component. Permission `website.components.manage`; CONFLICT when the name is taken. */
export async function createComponent(ctx: ServiceContext, name: string, raw: unknown): Promise<LibraryEntry> {
  assertCan(ctx.actor, 'website.components.manage')
  const key = parseInput(ComponentKey, name)
  const input = parseInput(ComponentInput, raw)
  return ctx.db.transaction(async (tx) => {
    const [taken] = await tx.select({ name: websiteComponents.name }).from(websiteComponents).where(eq(websiteComponents.name, key))
    if (taken) throw conflict(`There is already a component named ${key}`)
    // The styles' row before the breakpoints are read, as a publish takes it, since its fold rules are written below.
    if (foldsIn(input.tree).size) await lockStyleSheet(tx)
    const tree = await checkedTree(tx, key, input, embedRule(ctx, null))
    const [row] = await tx.insert(websiteComponents).values({ name: key, ...columnsOf(input, tree), updatedBy: teamMemberIdOf(ctx) }).returning()
    if (foldsChanged(null, tree)) await refreshFoldRules(tx)
    await recordAudit(tx, ctx, { action: 'website.components.create', targetType: 'component', targetId: key, summary: `Made the component ${input.label}` })
    return entryOf(row!)
  })
}

/** The refusal of a change based on a component someone else saved since (W2): the editor offers to read it again. */
export const componentChanged = () => conflict({ key: 'website.errors.componentChanged' }, 'The component was changed by someone else since you read it: read it again and redo the change')

/** The `revision` a change of a component is based on (its `updatedAt` as read), taken off the body; VALIDATION without one. */
export function revisionOf(raw: unknown): { revision: string, rest: unknown } {
  const { revision, ...rest } = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as { revision?: unknown } : {}
  if (typeof revision !== 'string') throw validation('Invalid component', [{ path: 'revision', message: 'The revision of the component this change is based on is needed' }])
  return { revision, rest }
}

/**
 * Changes a component. Permission `website.components.manage`; NOT_FOUND. CONFLICT, naming where it is used, when it
 * would remove a property, slot or variant, or change a property's type, that a page or another component uses.
 * The body carries the `revision` it was based on (the `updatedAt` it read), else VALIDATION; when someone changed the
 * component since, CONFLICT (`website.errors.componentChanged`) and nothing changes, since this replaces it whole (W2).
 * The row is locked for the check; its animations' saves lock it too, so tidying them never undoes one.
 */
export async function updateComponent(ctx: ServiceContext, name: string, raw: unknown): Promise<LibraryEntry> {
  assertCan(ctx.actor, 'website.components.manage')
  const { revision, rest } = revisionOf(raw)
  const input = parseInput(ComponentInput, rest)
  return ctx.db.transaction(async (tx) => {
    const [current] = await tx.select().from(websiteComponents).where(eq(websiteComponents.name, name)).for('update')
    if (!current) throw notFound('There is no such component')
    if (current.updatedAt.toISOString() !== revision) throw componentChanged()
    // The styles' row before the breakpoints are read, as a publish takes it, since its fold rules may be written below.
    if (foldsIn(input.tree).size || foldsIn(current.tree).size) await lockStyleSheet(tx)
    const tree = await checkedTree(tx, name, input, embedRule(ctx, current.tree))
    const uses = await componentUses(tx, name)
    const gone = (kind: 'props' | 'slots' | 'variants', still: (key: string) => boolean) => uses.filter(use => use[kind].some(key => !still(key)))
    const retyped = Object.entries(current.interface.props).filter(([prop, property]) => Object.hasOwn(input.props, prop) && input.props[prop]!.type !== property.type).map(([prop]) => prop)
    const byProps = gone('props', prop => Object.hasOwn(input.props, prop) && !retyped.includes(prop))
    if (byProps.length) throw stillUsed('A property that is removed or changes its type is still set', byProps)
    const bySlots = gone('slots', slot => Object.hasOwn(input.slots, slot))
    if (bySlots.length) throw stillUsed('A slot that is removed is still filled', bySlots)
    const byVariants = gone('variants', variant => Object.hasOwn(input.variants, variant))
    if (byVariants.length) throw stillUsed('A variant that is removed is still chosen', byVariants)
    const [row] = await tx.update(websiteComponents).set({ ...columnsOf(input, tree), updatedBy: teamMemberIdOf(ctx), updatedAt: new Date() }).where(eq(websiteComponents.name, name)).returning()
    await tidyInteractions(tx, name, tree)
    if (foldsChanged(current.tree, tree)) await refreshFoldRules(tx)
    await recordAudit(tx, ctx, { action: 'website.components.update', targetType: 'component', targetId: name, summary: `Changed the component ${input.label}` })
    return entryOf(row!)
  })
}

/**
 * Removes the component's interactions that name nodes its new tree no longer has (editor plan C7), in `tx`, under the
 * component's row lock, which a save of its interactions takes too.
 */
async function tidyInteractions(tx: DbOrTx, name: string, tree: NodeTree): Promise<void> {
  const [row] = await tx.select({ interactions: websiteComponentInteractions.interactions }).from(websiteComponentInteractions).where(eq(websiteComponentInteractions.component, name))
  if (!row) return
  const treeId = `component-${name}`
  const list = row.interactions as Interaction[]
  const broken = new Set(interactionReferences({ version: INTERACTIONS_VERSION, trees: { [treeId]: list } }, treeId, tree).map(reference => reference.interaction))
  if (broken.size) await tx.update(websiteComponentInteractions).set({ interactions: list.filter(interaction => !broken.has(interaction.id)) }).where(eq(websiteComponentInteractions.component, name))
}

/** Removes a component and its local styles. Permission `website.components.manage`; NOT_FOUND; CONFLICT while used. */
export async function deleteComponent(ctx: ServiceContext, name: string): Promise<void> {
  assertCan(ctx.actor, 'website.components.manage')
  await ctx.db.transaction(async (tx) => {
    const [current] = await tx.select({ name: websiteComponents.name, label: websiteComponents.label }).from(websiteComponents).where(eq(websiteComponents.name, name)).for('update')
    if (!current) throw notFound('There is no such component')
    const uses = await componentUses(tx, name)
    if (uses.length) throw stillUsed('The component is still used', uses)
    await tx.delete(websiteComponents).where(eq(websiteComponents.name, name))
    await recordAudit(tx, ctx, { action: 'website.components.delete', targetType: 'component', targetId: name, summary: `Removed the component ${current.label || name}` })
  })
}

/** Where a component is used, for the editor. Permission `website.components.read`; NOT_FOUND. */
export async function listComponentUses(ctx: ServiceContext, name: string): Promise<ComponentUse[]> {
  await getComponent(ctx, name)
  return componentUses(ctx.db, name)
}

/**
 * Makes a component of nodes of a tree (WS1: the editor's "Make component" and the MCP tool `website_make_component`):
 * the nodes, next to each other in one list, become the new component's tree with their ids kept, and an instance of it
 * takes their place. Returns the tree with the instance, its id, and the ids that moved (their own styles go with them,
 * which the caller does: the editor in its draft of the styles, the tool in the stored ones). Permission
 * `website.components.manage`; VALIDATION for nodes that aren't next to each other; CONFLICT when the name is taken.
 * The page itself is not saved here.
 *
 * With `interactions` (the tree's animations as the caller has them) and the right to change animations
 * (`website.styles.update` and `website.pages.design`), the animations of the moved nodes are stored as the new
 * component's, in the same transaction (`splitInteractions`): `animations` are those that moved, `dropped` the ids of
 * those that name moved and unmoved nodes (neither tree can keep them), `remaining` what the tree keeps. The caller
 * saves `remaining` as the tree's animations. Without the right they all stay, as `remaining`.
 */
export async function makeComponent(ctx: ServiceContext, name: string, raw: unknown): Promise<{ tree: NodeTree, instanceId: string, moved: string[], animations: Interaction[], dropped: string[], remaining: Interaction[] }> {
  assertCan(ctx.actor, 'website.components.manage')
  const input = parseInput(MakeComponentInput, raw)
  const tree = asNodeTree(input.tree)
  const chosen = componentSelection(tree, input.nodeIds)
  if (!chosen) throw validation('Invalid input', [{ path: 'nodeIds', message: 'Elements of the page, next to each other in one list' }])
  const instance = { id: createNodeId(), type: 'component', component: name }
  let without: NodeTree
  let next: NodeTree
  try {
    without = chosen.nodes.reduce((at, node) => removeNode(at, node.id), tree)
    next = insertNode(without, instance, { parentId: chosen.parentId, list: chosen.list, index: chosen.index })
  } catch (error) {
    if (error instanceof TreeOperationError) throw validation(error.message)
    throw error
  }
  const moved = idsIn(chosen.nodes)
  const all = (input.interactions ?? []) as Interaction[]
  const mayMove = can(ctx.actor, 'website.styles.update') && can(ctx.actor, 'website.pages.design')
  const split = mayMove ? splitInteractions(all, moved, playedIn(without.nodes)) : { moved: [], dropped: [], remaining: all }
  await inTransaction(ctx, async (tx) => {
    const made = await createComponent(tx, name, { label: input.label, tree: { version: 2, nodes: chosen.nodes } })
    // Saved against the revision it was just made at, as any save of a component's animations is (W2).
    if (split.moved.length) await saveTreeInteractions(tx, `component-${name}`, { interactions: split.moved, revision: made.updatedAt })
  })
  return { tree: next, instanceId: instance.id, moved: [...moved], animations: split.moved, dropped: split.dropped, remaining: split.remaining }
}
