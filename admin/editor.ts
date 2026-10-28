import { childLists, childrenIn, createNodeId, findNode, listNames, type Expression, type ListName, type NodeTree, type TreeNode } from '@shadestack/tree'
import { GLOBAL_ATTRIBUTES, tagSpec, type AttributeSpec } from '@shadestack/tree/html'
import type { CanvasOperation } from '@shadestack/plugin-sdk/shared'

/*
 * The website editor's structure (editor plan C2, C3), without Vue or the DOM: the rows of the structure panel, the
 * selection in page order, where a node goes when moved with the keyboard, what a change sends the canvas, the undo
 * history, the clipboard's format, the elements the picker offers and the attributes the settings panel shows. A page
 * is a tree of elements and text (editor plan C3), with If / Else and Each nodes (C4): an element holds its `children`,
 * an If its `then` and `else`, an Each its `children` (shown for each item) and `empty` (shown when there are none), an
 * island (C4b: a part per visitor, or a part that responds in the browser) its `children`.
 */

/** Where a node goes, as the tree's operations take it: in `list` (default `children`) of `parentId` (null: the top level) at `index`. */
export interface NodePosition {
  parentId: string | null
  list?: ListName
  index: number
}

/** The lists the structure panel shows a node's children in: an If's and an Each's both, even while empty; an element's own. */
export function listsOf(node: TreeNode): ListName[] {
  return node.type === 'if' || node.type === 'each' ? [...listNames(node)] : childLists(node).map(([list]) => list)
}

/** Every node `node` holds directly, in its lists' order. */
export const childrenOf = (node: TreeNode): TreeNode[] => childLists(node).flatMap(([, children]) => children)

/**
 * One row of the structure panel: a node, or one of the lists of an If or an Each (its row's id is `<node id>:<list>`,
 * never a node's, as node ids hold no `:`), how deep it stands and where.
 */
export interface OutlineRow {
  id: string
  /** The element's tag, `text`, `if`, `each`, or `list` for a list's row. */
  type: string
  depth: number
  parentId: string | null
  /** The list it stands in, or (a list's row) the list it is. */
  list: ListName
  index: number
  /** Whether it holds other nodes (or lists) now. */
  hasChildren: boolean
}

/** The row id of a list of an If or an Each. */
export const listRowId = (nodeId: string, list: ListName): string => `${nodeId}:${list}`

/** The node and list a list's row stands for, or null for a node's row. */
export function listOfRow(id: string): { nodeId: string, list: ListName } | null {
  const at = id.indexOf(':')
  return at < 0 ? null : { nodeId: id.slice(0, at), list: id.slice(at + 1) as ListName }
}

type OutlineStep
  = | { node: TreeNode, depth: number, parentId: string | null, list: ListName, index: number }
    | { header: ListName, owner: TreeNode, depth: number }

/**
 * Every node in page order, each with its depth, with an If's and an Each's lists as rows of their own; the insides of
 * collapsed nodes are left out.
 */
export function outline(tree: NodeTree, collapsed: ReadonlySet<string> = new Set()): OutlineRow[] {
  const rows: OutlineRow[] = []
  const stack: OutlineStep[] = tree.nodes.map((node, index): OutlineStep => ({ node, depth: 0, parentId: null, list: 'children', index })).reverse()
  const pushList = (owner: TreeNode, list: ListName, depth: number) => {
    const children = childrenIn(owner, list)
    for (let at = children.length - 1; at >= 0; at--) stack.push({ node: children[at]!, depth, parentId: owner.id, list, index: at })
  }
  while (stack.length) {
    const step = stack.pop()!
    if ('header' in step) {
      rows.push({ id: listRowId(step.owner.id, step.header), type: 'list', depth: step.depth, parentId: step.owner.id, list: step.header, index: -1, hasChildren: childrenIn(step.owner, step.header).length > 0 })
      continue
    }
    const { node, depth, parentId, list, index } = step
    const logic = node.type === 'if' || node.type === 'each'
    rows.push({ id: node.id, type: node.type === 'element' ? node.tag : node.type, depth, parentId, list, index, hasChildren: logic || childrenOf(node).length > 0 })
    if (collapsed.has(node.id)) continue
    const lists = listsOf(node)
    for (let at = lists.length - 1; at >= 0; at--) {
      if (logic) {
        pushList(node, lists[at]!, depth + 2)
        stack.push({ header: lists[at]!, owner: node, depth: depth + 1 })
      } else {
        pushList(node, lists[at]!, depth + 1)
      }
    }
  }
  return rows
}

/** The selected nodes in page order, without those inside another selected node (they go with it), nor lists' rows. */
export function topSelected(tree: NodeTree, selected: ReadonlySet<string>): string[] {
  const rows = outline(tree).filter(row => row.type !== 'list')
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

/** Keyboard moves: up and down among its siblings, out of its parent, into the element (or If, or Each) before it. */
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
  const { parentId, list } = found
  const siblings = found.parent ? childrenIn(found.parent, list) : tree.nodes
  switch (direction) {
    case 'up': return found.index > 0 ? { parentId, list, index: found.index - 1 } : null
    case 'down': return found.index < siblings.length - 1 ? { parentId, list, index: found.index + 1 } : null
    case 'out': {
      if (!found.parent) return null
      const parent = findNode(tree, found.parent.id)!
      return { parentId: parent.parentId, list: parent.list, index: parent.index + 1 }
    }
    case 'in': {
      const before = siblings[found.index - 1]
      // Into its first list: an element's children, an If's `then`, an Each's items.
      const into = before ? listNames(before)[0] : undefined
      return before && into ? { parentId: before.id, list: into, index: childrenIn(before, into).length } : null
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
  type Copy = Record<string, unknown>
  const copy = structuredClone(node) as Copy
  const stack: Copy[] = [copy]
  while (stack.length) {
    const next = stack.pop()!
    next.id = createNodeId()
    for (const list of ['children', 'then', 'else', 'empty'] as const) {
      const nodes = next[list]
      if (Array.isArray(nodes)) stack.push(...nodes.filter((child): child is Copy => !!child && typeof child === 'object'))
    }
  }
  return copy
}

/** A path expression as text (`post.title`), else `…`. */
function pathText(expression: Expression): string {
  const path = expression as { type?: string, root?: string, keys?: unknown[] }
  return path.type === 'path' ? [path.root, ...(path.keys ?? [])].join('.') : '…'
}

/** The text of `node` and what it holds, in `locale` (else the first language it has), shortened for a label. */
export function textOf(node: TreeNode, locale: string, max = 60): string {
  const parts: string[] = []
  const stack: TreeNode[] = [node]
  while (stack.length && parts.join('').length < max) {
    const next = stack.shift()!
    // A bound text shows what it reads (`= post.title`).
    if (next.type === 'text' && next.value.kind === 'binding') parts.push(`= ${pathText(next.value.expression)} `)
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

/** The picker's groups, in order: `data` holds If, Each and the islands (editor plan C4). */
export const ELEMENT_GROUPS = ['layout', 'text', 'media', 'actions', 'data'] as const
export type ElementGroup = (typeof ELEMENT_GROUPS)[number]

/**
 * What a new Each loops over: a data source (the first the site has, to be changed in the Data tab), and the field
 * of its items its text shows when they have a text field (`title`).
 */
export interface KindContext {
  source?: { name: string, field?: string }
}

/** One thing the picker offers: a kind of element (its label is `website.editor.elements.<kind>`) and what it starts as. */
export interface ElementKind {
  kind: string
  group: ElementGroup
  /**
   * A new node of this kind, its text `word` (`website.editor.words.<kind>`) in `locale`, the site's default language.
   * An Each needs `context.source`, and isn't offered without one.
   */
  create: (locale: string, word: string, context: KindContext) => TreeNode
}

const text = (value: string, locale: string): TreeNode => ({ id: createNodeId(), type: 'text', value: { kind: 'literal', value: { [locale]: value } } })
const element = (tag: string, children: TreeNode[] = [], attributes?: Record<string, unknown>): TreeNode => ({
  id: createNodeId(),
  type: 'element',
  tag,
  ...(attributes ? { attributes: Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name, { kind: 'literal', value }])) } : {}),
  children
} as TreeNode)

/** A new If: shows what it holds (`true`) until its condition is set in the Data tab. */
function ifNode(locale: string, word: string): TreeNode {
  return { id: createNodeId(), type: 'if', condition: { kind: 'literal', value: true }, then: [element('p', [text(word, locale)])] }
}

/** A new Each over `source`'s items, each shown as a paragraph of its `field` (else the word), told apart by its id. */
function eachNode(locale: string, word: string, context: KindContext): TreeNode {
  const source = context.source
  if (!source) throw new Error('An Each needs a data source')
  const shown: TreeNode = source.field
    ? { id: createNodeId(), type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'item', keys: [source.field] } as Expression } }
    : text(word, locale)
  return {
    id: createNodeId(),
    type: 'each',
    source: { kind: 'literal', value: { source: source.name } },
    item: 'item',
    key: { type: 'path', root: 'item', keys: ['id'] } as Expression,
    children: [element('p', [shown])]
  }
}

/** A new part shown per visitor (a server island): a greeting by name for the signed-in; nothing for the others. */
function serverIsland(locale: string, word: string): TreeNode {
  return {
    id: createNodeId(),
    type: 'island',
    render: 'server',
    children: [{
      id: createNodeId(),
      type: 'if',
      condition: { kind: 'binding', expression: { type: 'path', root: 'visitor', keys: ['signedIn'] } as Expression },
      then: [element('p', [text(word, locale), { id: createNodeId(), type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'visitor', keys: ['name'] } as Expression } }])]
    }]
  }
}

/** A new part that responds in the browser (a client island): a button that shows and hides a paragraph. */
function clientIsland(locale: string, word: string): TreeNode {
  const button: TreeNode = {
    id: createNodeId(),
    type: 'element',
    tag: 'button',
    attributes: { type: { kind: 'literal', value: 'button' } },
    events: [{ on: 'click', actions: [{ action: 'toggleState', state: 'open' }] }],
    children: [text(word, locale)]
  }
  return {
    id: createNodeId(),
    type: 'island',
    render: 'client',
    state: { open: { type: 'boolean', initial: { kind: 'literal', value: false } } },
    children: [button, { id: createNodeId(), type: 'if', condition: { kind: 'binding', expression: { type: 'path', root: 'state', keys: ['open'] } as Expression }, then: [element('p', [text(word, locale)])] }]
  }
}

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
  { kind: 'button', group: 'actions', create: (locale, word) => element('button', [text(word, locale)], { type: 'button' }) },
  { kind: 'if', group: 'data', create: ifNode },
  { kind: 'each', group: 'data', create: eachNode },
  { kind: 'serverIsland', group: 'data', create: serverIsland },
  { kind: 'clientIsland', group: 'data', create: clientIsland }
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
