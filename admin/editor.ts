import { createNodeId, findNode, type NodeTree, type TreeNode } from '@shadestack/tree'
import { GLOBAL_ATTRIBUTES, tagSpec, type AttributeSpec } from '@shadestack/tree/html'
import type { CanvasOperation } from '@shadestack/plugin-sdk/shared'

/*
 * The website editor's structure (editor plan C2, C3), without Vue or the DOM: the rows of the structure panel, the
 * selection in page order, where a node goes when moved with the keyboard, what a change sends the canvas, the undo
 * history, the clipboard's format, the elements the picker offers and the attributes the settings panel shows. A page
 * is a tree of elements and text (editor plan C3); an element's children are its `children`.
 */

/** Where a node goes, as the tree's operations take it: inside `parentId` (null: the top level) at `index`. */
export interface NodePosition {
  parentId: string | null
  index: number
}

/** An element's children; a text has none. */
export const childrenOf = (node: TreeNode): TreeNode[] => (node.type === 'element' ? node.children ?? [] : [])

/** One row of the structure panel: a node, how deep it stands and where. */
export interface OutlineRow {
  id: string
  /** The element's tag, or `text`. */
  type: string
  depth: number
  parentId: string | null
  index: number
  /** Whether it holds other nodes now. */
  hasChildren: boolean
}

/** Every node in page order, each with its depth; the children of collapsed nodes are left out. */
export function outline(tree: NodeTree, collapsed: ReadonlySet<string> = new Set()): OutlineRow[] {
  const rows: OutlineRow[] = []
  const stack: { node: TreeNode, depth: number, parentId: string | null, index: number }[] = tree.nodes.map((node, index) => ({ node, depth: 0, parentId: null, index })).reverse()
  while (stack.length) {
    const { node, depth, parentId, index } = stack.pop()!
    const children = childrenOf(node)
    rows.push({ id: node.id, type: node.type === 'element' ? node.tag : node.type, depth, parentId, index, hasChildren: children.length > 0 })
    if (collapsed.has(node.id)) continue
    for (let at = children.length - 1; at >= 0; at--) stack.push({ node: children[at]!, depth: depth + 1, parentId: node.id, index: at })
  }
  return rows
}

/** The selected nodes in page order, without those inside another selected node (they go with it). */
export function topSelected(tree: NodeTree, selected: ReadonlySet<string>): string[] {
  const rows = outline(tree)
  const inside = (row: OutlineRow) => {
    for (let parent = row.parentId; parent; parent = rows.find(other => other.id === parent)?.parentId ?? null) {
      if (selected.has(parent)) return true
    }
    return false
  }
  return rows.filter(row => selected.has(row.id) && !inside(row)).map(row => row.id)
}

/** The selected rows from `anchor` to `id` in page order (a Shift click). */
export function rangeOf(rows: readonly OutlineRow[], anchor: string, id: string): string[] {
  const from = rows.findIndex(row => row.id === anchor)
  const to = rows.findIndex(row => row.id === id)
  if (from < 0 || to < 0) return [id]
  return rows.slice(Math.min(from, to), Math.max(from, to) + 1).map(row => row.id)
}

/** Keyboard moves: up and down among its siblings, out of its parent, into the element before it. */
export type MoveDirection = 'up' | 'down' | 'out' | 'in'

/**
 * Where node `id` goes when moved `direction` (an index as the move operation counts it, after the node left its
 * place), or null when it can't go that way: first or last already, at the top level, or with no element before it.
 * Into the element before it means at the end of its children; whether it may hold the node is the nesting rules' to
 * say when the move is made.
 */
export function moveTarget(tree: NodeTree, id: string, direction: MoveDirection): NodePosition | null {
  const found = findNode(tree, id)
  if (!found) return null
  const parentId = found.parentId
  const siblings = found.parent ? childrenOf(found.parent) : tree.nodes
  switch (direction) {
    case 'up': return found.index > 0 ? { parentId, index: found.index - 1 } : null
    case 'down': return found.index < siblings.length - 1 ? { parentId, index: found.index + 1 } : null
    case 'out': {
      if (!found.parent) return null
      const parent = findNode(tree, found.parent.id)!
      return { parentId: parent.parentId, index: parent.index + 1 }
    }
    case 'in': {
      const before = siblings[found.index - 1]
      return before?.type === 'element' ? { parentId: before.id, index: childrenOf(before).length } : null
    }
  }
}

/** The canvas's insert of node `id` as it stands in `tree` (after an insert, a copy or a paste). */
export function insertOperation(tree: NodeTree, id: string): CanvasOperation {
  const found = findNode(tree, id)
  if (!found) throw new Error(`There is no node "${id}"`)
  return { op: 'insert', node: found.node, position: { parentId: found.parentId, list: found.list, index: found.index } }
}

/** The canvas's move of node `id` to where it stands in `tree` (after the move). */
export function moveOperation(tree: NodeTree, id: string): CanvasOperation {
  const found = findNode(tree, id)
  if (!found) throw new Error(`There is no node "${id}"`)
  return { op: 'move', id, position: { parentId: found.parentId, list: found.list, index: found.index } }
}

/** The canvas's update of node `id` to what it is in `tree`: its own fields, never what it holds. */
export function updateOperation(tree: NodeTree, id: string): CanvasOperation {
  const node = findNode(tree, id)?.node
  if (!node) throw new Error(`There is no node "${id}"`)
  const { id: _id, type: _type, ...own } = node as TreeNode & { children?: unknown }
  delete own.children
  return { op: 'update', id, patch: own } as CanvasOperation
}

/**
 * Undo and redo over whole states (a tree, or the editor's tree and styles): the tree's operations share what they leave
 * alone, so a state per step is cheap. At
 * most `limit` steps back; a new change clears what could be redone.
 */
export class History<T = NodeTree> {
  private past: T[] = []
  private future: T[] = []
  constructor(private readonly limit = 100) {}

  /** Keeps `before`, the tree a change replaced. */
  record(before: T): void {
    this.past.push(before)
    if (this.past.length > this.limit) this.past.shift()
    this.future = []
  }

  /** The tree before `current`, or null with nothing to undo. */
  undo(current: T): T | null {
    const previous = this.past.pop()
    if (!previous) return null
    this.future.push(current)
    return previous
  }

  /** The tree `current` was undone from, or null with nothing to redo. */
  redo(current: T): T | null {
    const next = this.future.pop()
    if (!next) return null
    this.past.push(current)
    return next
  }

  get canUndo(): boolean {
    return this.past.length > 0
  }

  get canRedo(): boolean {
    return this.future.length > 0
  }
}

/** What the clipboard holds of copied nodes: plain JSON text, so another tab or page can paste it. */
const CLIPBOARD_KIND = 'shade:nodes'
const MAX_CLIPBOARD_NODES = 100

/** Copied nodes as clipboard text. */
export function clipboardText(nodes: readonly TreeNode[]): string {
  return JSON.stringify({ kind: CLIPBOARD_KIND, v: 1, nodes })
}

/**
 * The nodes in clipboard text, or null for anything else (text copied elsewhere, too many nodes). What it gives is
 * still untrusted: the insert operation checks each node.
 */
export function nodesFromClipboard(text: string): unknown[] | null {
  if (!text.startsWith('{') || text.length > 2_000_000) return null
  try {
    const value = JSON.parse(text) as { kind?: unknown, v?: unknown, nodes?: unknown }
    if (value.kind !== CLIPBOARD_KIND || value.v !== 1 || !Array.isArray(value.nodes)) return null
    return value.nodes.length && value.nodes.length <= MAX_CLIPBOARD_NODES ? value.nodes : null
  } catch {
    return null
  }
}

/**
 * A copy of `node` (untrusted: pasted or duplicated) with a new id for it and everything inside it, so it never takes
 * another node's id, or another node's local styles (decision 0015). Not a node: given back as it is, for the insert to
 * refuse.
 */
export function withNewIds(node: unknown): unknown {
  if (!node || typeof node !== 'object') return node
  const copy = structuredClone(node) as { id?: unknown, children?: unknown }
  const stack: { id?: unknown, children?: unknown }[] = [copy]
  while (stack.length) {
    const next = stack.pop()!
    next.id = createNodeId()
    if (Array.isArray(next.children)) stack.push(...next.children.filter((child): child is object => !!child && typeof child === 'object'))
  }
  return copy
}

/** The text of `node` and what it holds, in `locale` (else the first language it has), shortened for a label. */
export function textOf(node: TreeNode, locale: string, max = 60): string {
  const parts: string[] = []
  const stack: TreeNode[] = [node]
  while (stack.length && parts.join('').length < max) {
    const next = stack.shift()!
    if (next.type === 'text' && next.value.kind === 'literal') {
      const value = next.value.value
      parts.push(value[locale] ?? Object.values(value)[0] ?? '')
    }
    stack.unshift(...childrenOf(next))
  }
  const text = parts.join('').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

// ─── the element picker ──────────────────────────────────────────────────────────────────────────

/** The picker's groups, in order. */
export const ELEMENT_GROUPS = ['layout', 'text', 'media', 'actions'] as const
export type ElementGroup = (typeof ELEMENT_GROUPS)[number]

/** One thing the picker offers: a kind of element (its label is `website.editor.elements.<kind>`) and what it starts as. */
export interface ElementKind {
  kind: string
  group: ElementGroup
  /** A new node of this kind, its text `word` (`website.editor.words.<kind>`) in `locale`, the site's default language. */
  create: (locale: string, word: string) => TreeNode
}

const text = (value: string, locale: string): TreeNode => ({ id: createNodeId(), type: 'text', value: { kind: 'literal', value: { [locale]: value } } })
const element = (tag: string, children: TreeNode[] = [], attributes?: Record<string, unknown>): TreeNode => ({
  id: createNodeId(),
  type: 'element',
  tag,
  ...(attributes ? { attributes: Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name, { kind: 'literal', value }])) } : {}),
  children
} as TreeNode)

/** Every kind of element the picker offers, in its groups. A new text says what it is, to be typed over. */
export const ELEMENT_KINDS: readonly ElementKind[] = [
  { kind: 'section', group: 'layout', create: () => element('section') },
  { kind: 'box', group: 'layout', create: () => element('div') },
  { kind: 'header', group: 'layout', create: () => element('header') },
  { kind: 'footer', group: 'layout', create: () => element('footer') },
  { kind: 'article', group: 'layout', create: () => element('article') },
  { kind: 'aside', group: 'layout', create: () => element('aside') },
  { kind: 'heading', group: 'text', create: (locale, word) => element('h2', [text(word, locale)]) },
  { kind: 'paragraph', group: 'text', create: (locale, word) => element('p', [text(word, locale)]) },
  { kind: 'text', group: 'text', create: (locale, word) => text(word, locale) },
  { kind: 'quote', group: 'text', create: (locale, word) => element('blockquote', [element('p', [text(word, locale)])]) },
  { kind: 'list', group: 'text', create: (locale, word) => element('ul', [element('li', [text(word, locale)])]) },
  { kind: 'listItem', group: 'text', create: (locale, word) => element('li', [text(word, locale)]) },
  { kind: 'bold', group: 'text', create: (locale, word) => element('strong', [text(word, locale)]) },
  { kind: 'image', group: 'media', create: locale => element('img', [], { alt: { [locale]: '' } }) },
  { kind: 'link', group: 'actions', create: (locale, word) => element('a', [text(word, locale)], { href: '/' }) },
  { kind: 'button', group: 'actions', create: (locale, word) => element('button', [text(word, locale)], { type: 'button' }) }
]

/** Tags an element may be switched to in the settings panel: the others of its family (a heading's levels). */
export const TAG_FAMILIES: readonly (readonly string[])[] = [
  ['section', 'div', 'header', 'footer', 'article', 'aside', 'nav', 'main'],
  ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p'],
  ['ul', 'ol'],
  ['strong', 'em', 'span', 'small', 'mark']
]

/** The tags `tag` may be switched to (itself among them), or only itself. */
export const tagChoices = (tag: string): readonly string[] => TAG_FAMILIES.find(family => family.includes(tag)) ?? [tag]

/** The attributes the settings panel offers for `tag`: its own, then an id, a title and an accessible name. */
export function attributesOf(tag: string): [string, AttributeSpec][] {
  const own = Object.entries(tagSpec(tag)?.attributes ?? {})
  const global = (['id', 'title', 'aria-label'] as const).map(name => [name, GLOBAL_ATTRIBUTES[name]!] as [string, AttributeSpec])
  return [...own, ...global]
}
