import type { StyleSheet } from '@shadestack/styles'
import { createNodeId, findNode, type ListName, type NodeTree, type TreeNode } from '@shadestack/tree'

/*
 * What copying nodes needs on both sides: the editor copies, pastes and makes components in the browser, the server
 * does the same for the MCP tools (WS1), so they share these.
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

/**
 * `sheet` with the own styles `styles` (by the old ids of copied nodes) given to their copies in tree `treeId`: `ids`
 * maps each old id to the copy's (`withNewIds`). Undefined when no copied node has own styles.
 */
export function withCopiedStyles(sheet: StyleSheet, treeId: string, styles: OwnStyles, ids: ReadonlyMap<string, string>): StyleSheet | undefined {
  const copies = Object.fromEntries([...ids].flatMap(([old, copy]) => styles[old] ? [[copy, structuredClone(styles[old])]] : []))
  if (!Object.keys(copies).length) return undefined
  return { ...sheet, local: { ...sheet.local, [treeId]: { ...sheet.local?.[treeId], ...copies } } }
}
