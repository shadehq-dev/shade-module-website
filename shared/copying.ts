import { followsPointer, type Interaction } from '@shadestack/interactions'
import type { StyleSheet } from '@shadestack/styles'
import { createNodeId, findNode, type ListName, type NodeTree, type TreeNode } from '@shadestack/tree'

/*
 * What copying nodes needs on both sides: the editor copies, pastes and makes components in the browser, the server
 * does the same for the MCP tools, so they share these. What is kept by node id beside the tree goes with a copy: the
 * own styles of its nodes and the animations they start and play.
 */

/**
 * A copy of `node` (untrusted: pasted or duplicated) with a new id for it and everything inside it, so it never takes
 * another node's id, or another node's local styles (decision 0015). Not a node: given back as it is, for the insert to
 * refuse. `ids` collects each old id with its new one, so what is kept by id (own styles) can follow the copy.
 */
export function withNewIds(node: unknown, ids?: Map<string, string>): unknown {
  if (!node || typeof node !== 'object') return node
  type Copy = Record<string, unknown>
  const copy = structuredClone(node) as Copy
  const stack: Copy[] = [copy]
  while (stack.length) {
    const next = stack.pop()!
    const id = createNodeId()
    if (ids && typeof next.id === 'string') ids.set(next.id, id)
    next.id = id
    // The lists the tree's `childLists` walks: a component instance's slots and a slot's fallback too.
    const slots = next.slots && typeof next.slots === 'object' ? Object.values(next.slots) : []
    for (const nodes of [next.children, next.then, next.else, next.empty, next.fallback, ...slots]) {
      if (Array.isArray(nodes)) stack.push(...nodes.filter((child): child is Copy => !!child && typeof child === 'object'))
    }
  }
  return copy
}

/** The ids of the nodes a selection makes a component of, if they can: siblings in one list, in page order. */
export function componentSelection(tree: NodeTree, ids: readonly string[]): { parentId: string | null, list: ListName, index: number, nodes: TreeNode[] } | null {
  const found = ids.map(nodeId => findNode(tree, nodeId))
  if (!found.length || found.some(item => !item)) return null
  const first = found[0]!
  if (found.some(item => item!.parentId !== first.parentId || item!.list !== first.list)) return null
  const sorted = [...found].sort((a, b) => a!.index - b!.index)
  // Next to each other: a component replaces them in one place.
  if (sorted.some((item, at) => item!.index !== sorted[0]!.index + at)) return null
  return { parentId: first.parentId, list: first.list, index: sorted[0]!.index, nodes: sorted.map(item => item!.node) }
}

/** The own styles of a tree's nodes, by node id (`StyleSheet.local[treeId]`). */
export type OwnStyles = NonNullable<StyleSheet['local']>[string]

/** The own styles of the nodes `ids` name, for what goes with them when they are copied. */
export function ownStylesOf(own: OwnStyles | undefined, ids: ReadonlySet<string>): OwnStyles {
  return Object.fromEntries(Object.entries(own ?? {}).filter(([id]) => ids.has(id)))
}

/** The nodes an interaction names: its trigger's, its targets and the targets of its timeline's steps. */
export function nodesOfInteraction(interaction: Interaction): string[] {
  const node = (interaction.trigger as { node?: unknown }).node
  const named = typeof node === 'string' ? [node] : []
  if (followsPointer(interaction)) return named
  const steps = interaction.animation.kind === 'timeline' ? interaction.animation.steps.flatMap(step => step.targets ?? []) : []
  return [...named, ...interaction.targets, ...steps]
}

/** The interactions `ids` (copied, or played, nodes) take along: each whose every node is among them. */
export function interactionsOf(interactions: readonly Interaction[], ids: ReadonlySet<string>): Interaction[] {
  return interactions.filter((interaction) => {
    const nodes = nodesOfInteraction(interaction)
    return nodes.length > 0 && nodes.every(node => ids.has(node))
  })
}

/** The ids of the interactions the `playInteraction` actions in `nodes` (and what they hold) name. */
export function playedIn(nodes: readonly unknown[]): Set<string> {
  const played = new Set<string>()
  eachObject(nodes, (value) => {
    if (value.action === 'playInteraction' && typeof value.interaction === 'string') played.add(value.interaction)
  })
  return played
}

/** Calls `visit` on every object in `value`, arrays walked through. */
function eachObject(value: unknown, visit: (object: Record<string, unknown>) => void): void {
  const stack: unknown[] = [value]
  while (stack.length) {
    const next = stack.pop()
    if (Array.isArray(next)) stack.push(...next)
    else if (next && typeof next === 'object') {
      visit(next as Record<string, unknown>)
      stack.push(...Object.values(next))
    }
  }
}

/** An interaction id of at most 64 characters: `<id>-copy`, then `-copy-2`, `-copy-3` … for the first `taken` lacks. */
function copyId(id: string, taken: ReadonlySet<string>): string {
  const base = `${id.slice(0, 52)}-copy`
  for (let count = 1; ; count++) {
    const candidate = count === 1 ? base : `${base}-${count}`
    if (!taken.has(candidate)) return candidate
  }
}

/**
 * The animations that go with copied nodes (`ids`: each old node id with its copy's, as `withNewIds` collects them),
 * as copies naming the copied nodes under new ids (`<id>-copy`, unique among `taken`, the ids the tree they go into
 * has). One goes along when every node it names was copied; an island's (`on: 'action'`, which names only what it
 * animates) when a copied node plays it, too. One that also names a node left behind stays: its copy would animate the
 * original as well. `renamed`: each copied interaction's id with its copy's, for `withRenamedPlays`.
 */
export function copiedInteractions(interactions: readonly Interaction[], ids: ReadonlyMap<string, string>, taken: Iterable<string>, played: ReadonlySet<string> = new Set()): { interactions: Interaction[], renamed: Map<string, string> } {
  const used = new Set(taken)
  const renamed = new Map<string, string>()
  const copies = interactionsOf(interactions, new Set(ids.keys()))
    .filter(interaction => interaction.trigger.on !== 'action' || played.has(interaction.id))
    .map((interaction) => {
      const id = copyId(interaction.id, used)
      used.add(id)
      renamed.set(interaction.id, id)
      const copy = structuredClone(interaction) as Interaction & { trigger: { node?: string }, targets?: string[] }
      copy.id = id
      if (typeof copy.trigger.node === 'string') copy.trigger.node = ids.get(copy.trigger.node)!
      if (!followsPointer(copy)) {
        copy.targets = copy.targets.map(node => ids.get(node)!)
        if (copy.animation.kind === 'timeline') {
          for (const step of copy.animation.steps) if (step.targets) step.targets = step.targets.map(node => ids.get(node)!)
        }
      }
      return copy as Interaction
    })
  return { interactions: copies, renamed }
}

/** `nodes` (fresh copies: changed in place) with their `playInteraction` actions naming the copies `renamed` gives. */
export function withRenamedPlays<T>(nodes: T, renamed: ReadonlyMap<string, string>): T {
  if (!renamed.size) return nodes
  eachObject(nodes, (value) => {
    if (value.action === 'playInteraction' && typeof value.interaction === 'string' && renamed.has(value.interaction)) value.interaction = renamed.get(value.interaction)
  })
  return nodes
}

/**
 * `sheet` with the own styles `styles` (by the old ids of copied nodes) given to their copies in tree `treeId`: `ids`
 * maps each old id to the copy's (`withNewIds`). Undefined when no copied node has own styles.
 */
export function withCopiedStyles(sheet: StyleSheet, treeId: string, styles: OwnStyles, ids: ReadonlyMap<string, string>): StyleSheet | undefined {
  const copies = Object.fromEntries([...ids].flatMap(([old, copy]) => styles[old] ? [[copy, structuredClone(styles[old])]] : []))
  if (!Object.keys(copies).length) return undefined
  return { ...sheet, local: { ...sheet.local, [treeId]: { ...sheet.local?.[treeId], ...copies } } }
}

/**
 * What happens to a tree's animations when the nodes `moved` leave it for a component: those whose nodes all moved go
 * with them (`moved`, under the ids the nodes keep); those that name none stay (`remaining`); those that name moved and
 * unmoved nodes together can be kept by neither tree, since an animation names only nodes of its own, so they are
 * `dropped`. An island (`on: 'action'`) played by a node that stays is dropped too: the component's nodes can't be
 * reached from it. `played`: the animations the nodes that stay play (`playedIn`).
 */
export function splitInteractions(interactions: readonly Interaction[], moved: ReadonlySet<string>, played: ReadonlySet<string> = new Set()): { moved: Interaction[], dropped: string[], remaining: Interaction[] } {
  const result = { moved: [] as Interaction[], dropped: [] as string[], remaining: [] as Interaction[] }
  for (const interaction of interactions) {
    const nodes = nodesOfInteraction(interaction)
    if (!nodes.some(node => moved.has(node))) result.remaining.push(interaction)
    else if (nodes.every(node => moved.has(node)) && !(interaction.trigger.on === 'action' && played.has(interaction.id))) result.moved.push(interaction)
    else result.dropped.push(interaction.id)
  }
  return result
}
