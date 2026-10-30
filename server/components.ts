import { asc, eq, inArray, or, sql } from 'drizzle-orm'
import {
  assertCan,
  can,
  conflict,
  findMediaReferences,
  findVisitorRoute,
  listDataSources,
  notFound,
  parseInput,
  readPublishedForm,
  readSiteSettings,
  recordAudit,
  SYSTEM_ACTOR_ID,
  treeFormLookup,
  treeTypes,
  validation,
  type DbOrTx,
  type PublishedComponent,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import {
  childLists,
  createExpressionChecker,
  describeComponent,
  propertyProblem,
  propertyTypes,
  validateTree,
  walkNodes,
  type ComponentInterface,
  type ComponentLookup,
  type ComponentProperty,
  type JsonValue,
  type NodeTree,
  type TreeNode,
  WIDGETS,
  type WidgetName
} from '@shadestack/tree'
import { pages } from '../shared/collections'
import { INTERACTIONS_VERSION, interactionReferences, type Interaction } from '@shadestack/interactions'
import { emptyStyleSheet, validateStyles, type StyleSheet } from '@shadestack/styles'
import { ComponentInput, ComponentKey, type ComponentUse, type LibraryEntry } from '../shared/components'
import { AddStarterInput, type StarterInfo } from '../shared/starters'
import { websitePages, websitePagesVersions } from './collections.generated.sql'
import { buildGivenStarter, buildStarter, formShape, givenStarterInfo, givenStarters, sourceShape, starterList, starterNamed, type BuiltStarter, type FormShape, type GivenStarter } from './starters'
import { readStyleSheet } from './styles'
import { websiteComponentInteractions, websiteComponents, websiteComponentStyles, websiteStyles, type ComponentLabels } from './website.sql'

/*
 * The component library (decision 0014: components are data; editor plan C5). A component is a node tree with typed
 * properties (`props.title` in its tree), slots (where an instance's own nodes go) and variants (classes and property
 * defaults for its top elements), by the name instances use. Pages and other components hold instances; the tree field's
 * check (`treeComponents` in the manifest), the publish check and the renderer read the library as it is now, so a
 * change shows on every page that uses the component once it is next built.
 *
 * Changing one never breaks a page: removing a property, slot or variant, or changing a property's type, is refused
 * while a page's draft or live version, or another component, uses it, and the refusal lists where. Admins manage the
 * library (`website.components.manage`); everyone who reads pages reads it.
 */

type Row = typeof websiteComponents.$inferSelect

/** A record's entries by key: `jsonb` keeps no order, so the editor lists them alphabetically. */
const sorted = <T>(record: Readonly<Record<string, T>>): [string, T][] => Object.entries(record).sort(([a], [b]) => a.localeCompare(b))

const entryOf = (row: Row): LibraryEntry => {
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
 * Every component's full interface (`describeComponent` over its tree, through the components it uses), by name. A
 * component that places itself, or one it uses, gets no interface of its own beyond what is stored: the tree check
 * refuses the loop.
 */
export async function libraryOf(db: DbOrTx): Promise<Map<string, { row: Row, interface: ComponentInterface }>> {
  const rows = await db.select().from(websiteComponents)
  const byName = new Map(rows.map(row => [row.name, row]))
  const described = new Map<string, ComponentInterface>()
  const describing = new Set<string>()
  const lookup: ComponentLookup = (name) => {
    const row = byName.get(name)
    if (!row) return undefined
    const done = described.get(name)
    if (done) return done
    const own = { ...row.interface, variants: Object.keys(row.variants ?? {}) } as ComponentInterface
    if (describing.has(name)) return own
    describing.add(name)
    const full = { ...own, ...describeComponent(row.tree, { components: lookup }) } as ComponentInterface
    describing.delete(name)
    described.set(name, full)
    return full
  }
  return new Map(rows.map(row => [row.name, { row, interface: lookup(row.name)! }]))
}

/**
 * What the tree field's check and the tree operations know of components: the library as it is now, and SHADE's
 * accessible widgets by their reserved `shade:` names (decision 0017).
 */
export async function componentLookup(db: DbOrTx): Promise<ComponentLookup> {
  const library = await libraryOf(db)
  return name => name.startsWith('shade:') ? WIDGETS[name as WidgetName] : library.get(name)?.interface
}

/** The names of the components `nodes` hold instances of, however deep (not through the components themselves). */
export function instancesIn(nodes: readonly TreeNode[]): Set<string> {
  const names = new Set<string>()
  const stack = [...nodes]
  while (stack.length) {
    const node = stack.pop()!
    if (node.type === 'component') names.add(node.component)
    for (const [, children] of childLists(node)) stack.push(...children)
  }
  return names
}

/**
 * The library components `tree` uses, those they use included, as a published page gives them to the renderer, with
 * their nodes that have local styles. `all`: the whole library (the editor's canvas, where any may be added).
 */
export async function componentsForTree(db: DbOrTx, tree: NodeTree, all = false): Promise<Record<string, PublishedComponent>> {
  const library = await libraryOf(db)
  const wanted = new Set<string>(all ? library.keys() : [])
  const stack = [...instancesIn(tree.nodes)]
  while (stack.length) {
    const name = stack.pop()!
    if (wanted.has(name) || !library.has(name)) continue
    wanted.add(name)
    stack.push(...instancesIn(library.get(name)!.row.tree.nodes))
  }
  if (!wanted.size) return {}
  const styled = await db.select({ component: websiteComponentStyles.component, nodeId: websiteComponentStyles.nodeId }).from(websiteComponentStyles).where(inArray(websiteComponentStyles.component, [...wanted]))
  const out: Record<string, PublishedComponent> = {}
  for (const name of [...wanted].sort()) {
    const { row, interface: ui } = library.get(name)!
    out[name] = {
      tree: row.tree,
      interface: ui as unknown as Record<string, unknown>,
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
 * Where component `name` is used: every page whose working copy, live version or a version waiting to be published
 * holds an instance of it (decision 0012), and every other component whose tree does, with what each sets.
 */
export async function componentUses(db: DbOrTx, name: string): Promise<ComponentUse[]> {
  const needle = `%"component": "${name}"%`
  const compact = `%"component":"${name}"%`
  const holds = (column: typeof websitePages.content | typeof websitePagesVersions.content) => or(sql`${column}::text like ${needle}`, sql`${column}::text like ${compact}`)
  const [live, versions, components] = await Promise.all([
    db.select({ id: websitePages.id, title: websitePages.title, content: websitePages.content }).from(websitePages).where(holds(websitePages.content)),
    db.select({ id: websitePagesVersions.parentId, versionId: websitePagesVersions.id, title: websitePagesVersions.title, content: websitePagesVersions.content })
      .from(websitePagesVersions)
      .innerJoin(websitePages, or(eq(websitePages.latestVersionId, websitePagesVersions.id), eq(websitePages.publishedVersionId, websitePagesVersions.id)))
      .where(holds(websitePagesVersions.content)),
    db.select().from(websiteComponents).where(holds(websiteComponents.tree as never))
  ])
  const byPage = new Map<string, ComponentUse>()
  for (const page of [...live, ...versions]) {
    const found = usesIn(page.content?.nodes ?? [], name)
    if (!found) continue
    const known = byPage.get(page.id)
    byPage.set(page.id, known
      ? { ...known, props: [...new Set([...known.props, ...found.props])].sort(), slots: [...new Set([...known.slots, ...found.slots])].sort(), variants: [...new Set([...known.variants, ...found.variants])].sort() }
      : { kind: 'page', id: page.id, label: page.title ?? '', ...found })
  }
  const others = components.filter(row => row.name !== name).flatMap((row) => {
    const found = usesIn(row.tree.nodes, name)
    return found ? [{ kind: 'component' as const, id: row.name, label: row.label || row.name, ...found }] : []
  })
  return [...byPage.values(), ...others]
}

// ─── changing ────────────────────────────────────────────────────────────────────────────────────

const userIdOf = (ctx: ServiceContext) => (ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null)

/** The slots a component's tree places, by name. */
function placedSlots(tree: NodeTree): Set<string> {
  const names = new Set<string>()
  const stack = [...tree.nodes]
  while (stack.length) {
    const node = stack.pop()!
    if (node.type === 'slot') names.add(node.name)
    for (const [, children] of childLists(node)) stack.push(...children)
  }
  return names
}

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
 * Checks `input` as component `name`: its tree as a component's (`validateTree` with `kind: component`, its own
 * properties in scope as `props`, a source property's items as its source's, the library's other components, the
 * embeds `embeds` lets it hold), every declared slot placed once and none undeclared, defaults that fit their
 * properties, variants and their classes. Returns the tree as checked.
 */
async function checkedTree(db: DbOrTx, name: string, input: ComponentInput, embeds: 'any' | ReadonlyMap<string, string>): Promise<NodeTree> {
  const issues: { path: string, message: string }[] = []
  const props = Object.fromEntries(Object.entries(input.props).map(([prop, { label: _label, ...property }]) => [prop, property])) as Record<string, ComponentProperty>
  const types = treeTypes(pages.fields)
  const items: Record<string, NonNullable<ReturnType<NonNullable<typeof types.sources>>>> = {}
  for (const [prop, property] of Object.entries(props)) {
    if (property.type === 'choice' && !property.choices?.length) issues.push({ path: `props.${prop}.choices`, message: 'A choice needs its choices' })
    if (property.source !== undefined && property.type !== 'source') issues.push({ path: `props.${prop}.source`, message: 'Only a data source property names a source' })
    if (property.type === 'source' && property.source) {
      const item = types.sources?.({ source: property.source })
      if (item) items[prop] = item
      else issues.push({ path: `props.${prop}.source`, message: `The data source "${property.source}" does not exist` })
    }
  }
  for (const [prop, value] of Object.entries(input.defaults)) {
    const property = props[prop]
    if (!property) issues.push({ path: `defaults.${prop}`, message: `The component has no property ${prop}` })
    else {
      const problem = propertyProblem(property, value as JsonValue)
      if (problem) issues.push({ path: `defaults.${prop}`, message: `${prop}: ${problem}` })
    }
  }
  if (input.defaultVariant && !Object.hasOwn(input.variants, input.defaultVariant)) issues.push({ path: 'defaultVariant', message: `The component has no variant ${input.defaultVariant}` })
  const library = await componentLookup(db)
  const { languages } = await readSiteSettings(db)
  const checked = validateTree(input.tree, {
    kind: 'component',
    languages: { default: languages.default, others: languages.others.map(other => other.code) },
    // An instance of itself, here or through another component, is a loop: refused.
    components: other => (other === name ? undefined : library(other)),
    embeds: true,
    // Its client islands call plugins' visitor routes that are on, and keep what those say they answer.
    visitorRoutes: findVisitorRoute,
    // A form it sends goes to a published form, its controls named for that form's fields (C5c).
    forms: await treeFormLookup(db, input.tree),
    expressions: createExpressionChecker({ ...types, props: propertyTypes(props, items) })
  })
  if (!checked.ok) issues.push(...checked.issues.map(issue => ({ path: issue.path ? `tree.${issue.path}` : 'tree', message: issue.message })))
  else {
    const placed = placedSlots(checked.tree)
    for (const slot of Object.keys(input.slots)) if (!placed.has(slot)) issues.push({ path: `slots.${slot}`, message: `The slot ${slot} is not placed in the component` })
    for (const slot of placed) if (!Object.hasOwn(input.slots, slot)) issues.push({ path: 'tree', message: `The tree places a slot ${slot} the component doesn't declare` })
    for (const used of instancesIn(checked.tree.nodes)) if (used === name) issues.push({ path: 'tree', message: 'A component can\'t hold itself' })
    if (embeds !== 'any') {
      walkNodes(checked.tree, (node) => {
        if (node.type === 'embed' && embeds.get(node.id) !== node.html) issues.push({ path: 'tree', message: 'Only someone who may embed HTML adds or changes an embed' })
      })
    }
  }
  if (issues.length) throw validation('Invalid component', issues)
  return (checked as { tree: NodeTree }).tree
}

/** The row's columns for `input`. */
function columnsOf(input: ComponentInput, tree: NodeTree) {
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
  return conflict(`${message}: ${uses.map(use => `${use.kind === 'page' ? 'the page' : 'the component'} ${use.label || use.id}`).join(', ')}`)
}

/** Makes a component. Permission `website.components.manage`; CONFLICT when the name is taken. */
export async function createComponent(ctx: ServiceContext, name: string, raw: unknown): Promise<LibraryEntry> {
  assertCan(ctx.actor, 'website.components.manage')
  const key = parseInput(ComponentKey, name)
  const input = parseInput(ComponentInput, raw)
  return ctx.db.transaction(async (tx) => {
    const [taken] = await tx.select({ name: websiteComponents.name }).from(websiteComponents).where(eq(websiteComponents.name, key))
    if (taken) throw conflict(`There is already a component named ${key}`)
    const tree = await checkedTree(tx, key, input, embedRule(ctx, null))
    const [row] = await tx.insert(websiteComponents).values({ name: key, ...columnsOf(input, tree), updatedBy: userIdOf(ctx) }).returning()
    await recordAudit(tx, ctx, { action: 'website.components.create', targetType: 'component', targetId: key, summary: `Made the component ${input.label}` })
    return entryOf(row!)
  })
}

/**
 * Changes a component. Permission `website.components.manage`; NOT_FOUND. CONFLICT, naming where it is used, when it
 * would remove a property, slot or variant, or change a property's type, that a page or another component uses.
 */
export async function updateComponent(ctx: ServiceContext, name: string, raw: unknown): Promise<LibraryEntry> {
  assertCan(ctx.actor, 'website.components.manage')
  const input = parseInput(ComponentInput, raw)
  return ctx.db.transaction(async (tx) => {
    const [current] = await tx.select().from(websiteComponents).where(eq(websiteComponents.name, name)).for('update')
    if (!current) throw notFound('There is no such component')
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
    const [row] = await tx.update(websiteComponents).set({ ...columnsOf(input, tree), updatedBy: userIdOf(ctx), updatedAt: new Date() }).where(eq(websiteComponents.name, name)).returning()
    await tidyInteractions(tx, name, tree)
    await recordAudit(tx, ctx, { action: 'website.components.update', targetType: 'component', targetId: name, summary: `Changed the component ${input.label}` })
    return entryOf(row!)
  })
}

/** Removes the component's interactions that name nodes its new tree no longer has (editor plan C7), in `tx`. */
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

/**
 * The starter components (editor plan C5b), the website's own and those other plugins that are on give it (SHADE
 * decision 0009), in `locale`, and which the library has. Permission `website.components.read`.
 */
export async function listStarters(ctx: ServiceContext, locale: string): Promise<StarterInfo[]> {
  assertCan(ctx.actor, 'website.components.read')
  const names = new Set((await ctx.db.select({ name: websiteComponents.name }).from(websiteComponents)).map(row => row.name))
  return [
    ...starterList(locale).map(starter => (starter.source || starter.form ? starter : { ...starter, added: names.has(starter.name) })),
    ...givenStarters().map(given => ({ ...givenStarterInfo(given, locale), added: names.has(given.starter.name) }))
  ]
}

/**
 * Adds a starter another plugin gives (SHADE decision 0009), with the ones it holds that the library lacks: its
 * component checked as any component (a plugin can't give what an admin couldn't build), its styles as any styles.
 */
async function addGivenStarter(ctx: ServiceContext, given: GivenStarter, locale: string): Promise<LibraryEntry> {
  const { languages } = await readSiteSettings(ctx.db)
  const options = { locale, languages: [languages.default, ...languages.others.map(other => other.code)] }
  const all = givenStarters().filter(other => other.plugin === given.plugin)
  return ctx.db.transaction(async (tx) => {
    const sheet = await readStyleSheet(tx)
    const taken = new Set((await tx.select({ name: websiteComponents.name }).from(websiteComponents)).map(row => row.name))
    if (taken.has(given.starter.name)) throw conflict(`There is already a component named ${given.starter.name}`)
    const held = (given.starter.requires ?? []).filter(name => !taken.has(name)).map((name) => {
      const found = all.find(other => other.starter.name === name)
      if (!found) throw validation('The starter can\'t be added', [{ path: 'requires', message: `It holds ${name}, which ${given.plugin} doesn't give` }])
      return found
    })
    const added: BuiltStarter[] = [...held, given].map(one => buildGivenStarter(one, options))
    let row: Row | undefined
    for (const component of added) {
      const parsed = ComponentInput.safeParse(component.input)
      if (!parsed.success) throw validation('The starter can\'t be added', parsed.error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message })))
      // Never raw HTML from another plugin: an embed is the admin's own, behind its own permission.
      const tree = await checkedTree(tx, component.name, parsed.data, new Map())
      ;[row] = await tx.insert(websiteComponents).values({ name: component.name, ...columnsOf(parsed.data, tree), updatedBy: userIdOf(ctx) }).returning()
    }
    await addStarterStyles(tx, sheet, added, true)
    await recordAudit(tx, ctx, { action: 'website.components.create', targetType: 'component', targetId: given.starter.name, summary: `Added the starter component ${added.at(-1)!.input.label}`, meta: { starter: given.starter.name, plugin: given.plugin, with: added.slice(0, -1).map(component => component.name) } })
    return entryOf(row!)
  })
}

/**
 * Adds the starter `name` to the library (editor plan C5b), with the starters its slots take when the library lacks
 * them (an FAQ's questions). Once added, each is an ordinary component.
 * - Permission `website.components.manage`. NOT_FOUND for an unknown starter.
 * - List and Cards need `source`, a data source whose items have a text to show (VALIDATION), and are added once per
 *   source (`list-posts`). Form needs `form`, a published form, and is added once per form (`form-contact`, C5c).
 *   CONFLICT when the library already has a component by its name: it is left alone.
 * - In one transaction: the components, checked as any component is, their elements' own styles, and the classes of
 *   their variants the site's styles don't have yet (a class with that id is kept as it is).
 */
export async function addStarter(ctx: ServiceContext, name: string, raw: unknown): Promise<LibraryEntry> {
  assertCan(ctx.actor, 'website.components.manage')
  const starter = starterNamed(name)
  const given = starter ? undefined : givenStarters().find(other => other.starter.name === name)
  if (!starter && !given) throw notFound('There is no such starter')
  const { locale, source, form } = parseInput(AddStarterInput, raw)
  if (given) return addGivenStarter(ctx, given, locale)
  if (!starter) throw notFound('There is no such starter')
  let shape: Exclude<ReturnType<typeof sourceShape>, string> | undefined
  if (starter.source) {
    if (!source) throw validation('Choose the data', [{ path: 'source', message: 'Choose which data it shows' }])
    const info = (await listDataSources(ctx)).find(candidate => candidate.name === source)
    if (!info) throw validation('Choose the data', [{ path: 'source', message: `The data source "${source}" does not exist` }])
    const found = sourceShape(info)
    if (typeof found === 'string') throw validation('Choose the data', [{ path: 'source', message: found }])
    shape = found
  }
  const { languages } = await readSiteSettings(ctx.db)
  const codes = [languages.default, ...languages.others.map(other => other.code)]
  let formOf: FormShape | undefined
  if (starter.form) {
    if (!form) throw validation('Choose the form', [{ path: 'form', message: 'Choose which form it sends' }])
    const read = await readPublishedForm(ctx, form).catch(() => null)
    if (!read) throw validation('Choose the form', [{ path: 'form', message: 'There is no published form with this id' }])
    formOf = formShape(read.form, read.translations, codes)
  }
  return ctx.db.transaction(async (tx) => {
    const sheet = await readStyleSheet(tx)
    const options = { locale, languages: codes, sheet, ...(shape ? { source: shape } : {}), ...(formOf ? { form: formOf } : {}) }
    const taken = new Set((await tx.select({ name: websiteComponents.name }).from(websiteComponents)).map(row => row.name))
    const built = buildStarter(starter, options)
    if (taken.has(built.name)) throw conflict(`There is already a component named ${built.name}`)
    const added: BuiltStarter[] = [
      ...(starter.requires ?? []).filter(required => !taken.has(required)).map(required => buildStarter(starterNamed(required)!, options)),
      built
    ]
    let row: Row | undefined
    for (const component of added) {
      const tree = await checkedTree(tx, component.name, component.input, 'any')
      ;[row] = await tx.insert(websiteComponents).values({ name: component.name, ...columnsOf(component.input, tree), updatedBy: userIdOf(ctx) }).returning()
    }
    await addStarterStyles(tx, sheet, added)
    await recordAudit(tx, ctx, { action: 'website.components.create', targetType: 'component', targetId: built.name, summary: `Added the starter component ${built.input.label}`, meta: { starter: name, with: added.slice(0, -1).map(component => component.name) } })
    return entryOf(row!)
  })
}

/**
 * The starters' own styles and their variants' classes, added to the site's styles, checked as a whole. The website's
 * own are written here, so one that doesn't pass is a bug; another plugin's (`given`) are refused as invalid.
 */
async function addStarterStyles(tx: DbOrTx, sheet: StyleSheet, added: readonly BuiltStarter[], given = false): Promise<void> {
  const known = new Set(sheet.classes.map(item => item.id))
  const classes = added.flatMap(component => component.classes).filter(item => !known.has(item.id))
  const local = { ...sheet.local, ...Object.fromEntries(added.map(component => [`component-${component.name}`, component.local])) }
  const result = validateStyles({ ...sheet, classes: [...sheet.classes, ...classes], local })
  if (!result.ok && given) throw validation('The starter\'s styles are invalid', result.issues.map(issue => ({ path: `styles.${issue.path}`, message: issue.message })))
  // A starter's styles are written here: one that doesn't pass is a bug in it, not the admin's to fix.
  if (!result.ok) throw new Error(`Starter styles: ${result.issues.map(issue => `${issue.path}: ${issue.message}`).join('; ')}`)
  if (classes.length) {
    const [current] = await tx.select({ sheet: websiteStyles.sheet }).from(websiteStyles).where(eq(websiteStyles.id, 1))
    const stored = current?.sheet ?? emptyStyleSheet()
    const next = { ...stored, classes: [...stored.classes, ...result.styles.classes.filter(item => classes.some(added => added.id === item.id))] }
    await tx.insert(websiteStyles).values({ id: 1, sheet: next }).onConflictDoUpdate({ target: websiteStyles.id, set: { sheet: next, updatedAt: new Date() } })
  }
  const rows = added.flatMap(component => Object.entries(result.styles.local?.[`component-${component.name}`] ?? {}).map(([nodeId, style]) => ({ component: component.name, nodeId, style: style as { rules: unknown[] } })))
  if (rows.length) await tx.insert(websiteComponentStyles).values(rows)
}

/** Where a component is used, for the editor. Permission `website.components.read`; NOT_FOUND. */
export async function listComponentUses(ctx: ServiceContext, name: string): Promise<ComponentUse[]> {
  await getComponent(ctx, name)
  return componentUses(ctx.db, name)
}
