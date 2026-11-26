import { childLists, childrenIn, createNodeId, findNode, isBinding, listNames, SCHEMA_VERSION, WIDGETS, type Expression, type ListName, type NodeTree, type TreeNode, type WidgetName } from '@shadestack/tree'
import { GLOBAL_ATTRIBUTES, tagSpec, type AttributeSpec } from '@shadestack/tree/html'
import type { CanvasOperation } from '@shadestack/tree/canvas'
import type { LibraryEntry } from '../shared/components.ts'
import { LINK_CLASS } from './styles.ts'

import type { Interaction } from '@shadestack/interactions'
import type { OwnStyles } from '../shared/copying.ts'

export { componentSelection, withNewIds } from '../shared/copying.ts'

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

/** The slots of a component, by its name, as the library declares them (C5): what an instance's lists are. */
export type SlotsOf = (component: string) => readonly string[]

/**
 * The lists the structure panel shows a node's children in: an If's and an Each's both, even while empty; a component
 * instance's slots, each, as the library declares them (`slotsOf`, C5); an element's own.
 */
export function listsOf(node: TreeNode, slotsOf: SlotsOf = () => []): ListName[] {
  if (node.type === 'if' || node.type === 'each') return [...listNames(node)]
  if (node.type === 'component') return [...new Set([...slotsOf(node.component), ...Object.keys(node.slots ?? {})])].map(name => `slot:${name}` as const)
  return childLists(node).map(([list]) => list)
}

/** Whether the structure panel shows a node's lists as rows of their own: an If's, an Each's, an instance's slots. */
const hasListRows = (node: TreeNode) => node.type === 'if' || node.type === 'each' || node.type === 'component'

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

/** The row id of a list of an If, an Each or an instance's slot. */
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
export function outline(tree: NodeTree, collapsed: ReadonlySet<string> = new Set(), slotsOf: SlotsOf = () => []): OutlineRow[] {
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
    const lists = listsOf(node, slotsOf)
    const logic = hasListRows(node)
    rows.push({ id: node.id, type: node.type === 'element' ? node.tag : node.type, depth, parentId, list, index, hasChildren: (logic && lists.length > 0) || childrenOf(node).length > 0 })
    if (collapsed.has(node.id)) continue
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
  private readonly limit: number

  constructor(limit = 100) {
    this.limit = limit
  }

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

  /** Forgets every step: the page was read again, and its older states are not to be undone into. */
  clear(): void {
    this.past = []
    this.future = []
  }
}

/** What the clipboard holds of copied nodes: plain JSON text, so another tab or page can paste it. */
const CLIPBOARD_KIND = 'shade:nodes'
const MAX_CLIPBOARD_NODES = 100

/**
 * Copied nodes as clipboard text, with their own styles (by node id) and the animations that go with them, so a paste
 * on another page keeps their look and motion.
 */
export function clipboardText(nodes: readonly TreeNode[], styles: OwnStyles = {}, animations: readonly Interaction[] = []): string {
  return JSON.stringify({ kind: CLIPBOARD_KIND, v: 1, nodes, ...(Object.keys(styles).length ? { styles } : {}), ...(animations.length ? { animations } : {}) })
}

/**
 * The animations in clipboard text: those shaped enough to copy (an id, a trigger, and the targets and animation of
 * one that plays). What the copies become is still untrusted: the editor checks them as typed, the save again.
 */
export function animationsFromClipboard(text: string): Interaction[] {
  try {
    const { animations } = JSON.parse(text) as { animations?: unknown }
    if (!Array.isArray(animations)) return []
    return animations.filter((item: unknown): item is Interaction => {
      const value = item as Record<string, unknown> | null
      if (!value || typeof value !== 'object' || typeof value.id !== 'string') return false
      const trigger = value.trigger as Record<string, unknown> | null
      if (!trigger || typeof trigger !== 'object' || typeof trigger.on !== 'string' || (trigger.node !== undefined && typeof trigger.node !== 'string')) return false
      if (trigger.on === 'pointer') return true
      const animation = value.animation as Record<string, unknown> | null
      const strings = (list: unknown) => Array.isArray(list) && list.every(entry => typeof entry === 'string')
      return strings(value.targets) && !!animation && typeof animation === 'object'
        && (animation.kind !== 'timeline' || (Array.isArray(animation.steps) && animation.steps.every((step: unknown) => !!step && typeof step === 'object' && ((step as { targets?: unknown }).targets === undefined || strings((step as { targets?: unknown }).targets)))))
    })
  } catch {
    return []
  }
}

/** The own styles in clipboard text (by the copied nodes' ids); what the insert and the styles' check take is untrusted. */
export function stylesFromClipboard(text: string): OwnStyles {
  try {
    const { styles } = JSON.parse(text) as { styles?: unknown }
    return styles && typeof styles === 'object' && !Array.isArray(styles) ? styles as OwnStyles : {}
  } catch {
    return {}
  }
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

/** A path expression as text (`post.title`), else `…`. */
function pathText(expression: Expression): string {
  const path = expression as { type?: string, root?: string, keys?: unknown[] }
  return path.type === 'path' ? [path.root, ...(path.keys ?? [])].join('.') : '…'
}

/** Whether `node` runs on in the same line of text: a text, or a phrasing element (`strong`, `a`, `span`…) other than a line break. */
const inline = (node: TreeNode): boolean => node.type === 'text' || (node.type === 'element' && node.tag !== 'br' && !!tagSpec(node.tag)?.phrasing)

/**
 * The text of `node` and what it holds, in `locale` (else the first language it has), shortened for a label. Texts of
 * different blocks are kept apart by a space; a word split over inline elements (`<strong>Fiets</strong>en`) is not.
 */
export function textOf(node: TreeNode, locale: string, max = 60): string {
  let text = ''
  const collect = (next: TreeNode) => {
    // A bound text shows what it reads (`= post.title`).
    if (next.type === 'text' && isBinding(next.value)) text += `= ${pathText(next.value.expression)} `
    if (next.type === 'text' && next.value.kind === 'literal') {
      const value = next.value.value
      text += value[locale] ?? Object.values(value)[0] ?? ''
    }
    let previous: TreeNode | undefined
    for (const child of childrenOf(next)) {
      if (text.length >= max) return
      if (previous && !(inline(previous) && inline(child))) text += ' '
      collect(child)
      previous = child
    }
  }
  collect(node)
  text = text.replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

// ─── components (editor plan C5) ─────────────────────────────────────────────────────────────────

/** What the editor knows of a library component to make an instance: its name, label and properties. */
export interface ComponentSummary {
  name: string
  label: string
  props: Record<string, { type: string, label: string, required?: boolean, choices?: string[] }>
  defaults?: Record<string, unknown>
}

/**
 * SHADE's widgets (decision 0016) as the editor's library speaks of components, so the structure panel shows their
 * slots and the settings panel their properties. Their names in the editor are `website.builtins.<widget>.label`,
 * `.props.<property>` and `.slots.<slot>` (`label` translates a key). The tree's rules take `WIDGETS` itself.
 */
export function widgetEntries(label: (key: string) => string): Record<string, LibraryEntry> {
  return Object.fromEntries((Object.entries(WIDGETS) as [WidgetName, (typeof WIDGETS)[WidgetName]][]).map(([name, widget]) => {
    const key = `website.builtins.${name.slice('shade:'.length)}`
    const entry: LibraryEntry = {
      name,
      label: label(`${key}.label`),
      tree: { version: SCHEMA_VERSION, nodes: [] },
      props: Object.fromEntries(Object.entries(widget.props).flatMap(([prop, { type, required, translatable, choices }]) => type === 'data'
        ? []
        : [[prop, { type, label: label(`${key}.props.${prop}`), required, translatable, ...(choices ? { choices: [...choices] } : {}) }]])),
      slots: Object.fromEntries(Object.entries(widget.slots).map(([slot, { allow }]) => [slot, { label: label(`${key}.slots.${slot}`), ...(allow ? { allow: [...allow] } : {}) }])),
      variants: {},
      defaults: {},
      updatedAt: ''
    }
    return [name, entry]
  }))
}

/**
 * The picker's kind for a library component: an instance of it, its required properties filled so it saves (with the
 * component's default when it has one, else a text says the property's name, a number 0, a choice its first), the
 * rest left to the component's defaults.
 */
export function componentKind(component: ComponentSummary): ElementKind {
  return {
    kind: `component:${component.name}`,
    label: component.label,
    group: 'components',
    create: (locale) => {
      const props: Record<string, unknown> = {}
      for (const [name, property] of Object.entries(component.props)) {
        if (!property.required) continue
        const stand = property.type === 'text' || property.type === 'richtext'
          ? (property.type === 'text' ? { [locale]: property.label } : null)
          : property.type === 'number' ? 0 : property.type === 'toggle' ? false : property.type === 'choice' ? property.choices?.[0] ?? null : null
        const value = component.defaults && Object.hasOwn(component.defaults, name) ? component.defaults[name] : stand
        if (value !== null) props[name] = { kind: 'literal', value }
      }
      return { id: createNodeId(), type: 'component', component: component.name, ...(Object.keys(props).length ? { props } : {}) } as TreeNode
    }
  }
}

/**
 * The picker's kind for a raw HTML embed (editor plan rule 1, C5b): offered only to whoever may add one
 * (`website.embeds.manage`), a paragraph saying what it is to start with, its HTML written in its settings.
 */
export const embedKind: ElementKind = {
  kind: 'embed',
  group: 'media',
  create: (_locale, word) => ({ id: createNodeId(), type: 'embed', html: `<p>${word.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>` } as TreeNode)
}

/** The picker's kind for a slot, in a component's own tree: where an instance's own content goes, named `name`. */
export function slotKind(name: string): ElementKind {
  return {
    kind: 'slot',
    group: 'components',
    create: (locale, word) => ({ id: createNodeId(), type: 'slot', name, fallback: [element('p', [text(word, locale)])] } as TreeNode)
  }
}

/** A free slot name: `content`, then `content2`, … */
export function freeSlotName(taken: readonly string[]): string {
  for (let at = 1; ; at++) {
    const name = at === 1 ? 'content' : `content${at}`
    if (!taken.includes(name)) return name
  }
}

// ─── the element picker ──────────────────────────────────────────────────────────────────────────

/**
 * The picker's groups, in order: `widgets` holds SHADE's accessible widgets (decision 0016), `data` If, Each and the
 * islands (editor plan C4), `components` the library's components (and, in a component's own tree, a slot: C5).
 */
export const ELEMENT_GROUPS = ['layout', 'text', 'media', 'actions', 'widgets', 'data', 'components'] as const
export type ElementGroup = (typeof ELEMENT_GROUPS)[number]

/**
 * What a new Each loops over: a data source (the first the site has, to be changed in the Data tab), and the field
 * of its items its text shows when they have a text field (`title`).
 */
export interface KindContext {
  source?: { name: string, field?: string }
}

/**
 * One thing the picker offers: a kind of element (its label is `website.editor.elements.<kind>`, or `label`: a library
 * component's own name) and what it starts as.
 */
export interface ElementKind {
  kind: string
  group: ElementGroup
  label?: string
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

/** A widget (`shade:…`, decision 0016) with its properties (each a literal) and its slots' content. */
const widget = (component: string, props: Record<string, unknown>, slots: Record<string, TreeNode[]> = {}): TreeNode => ({
  id: createNodeId(),
  type: 'component',
  component,
  props: Object.fromEntries(Object.entries(props).map(([name, value]) => [name, { kind: 'literal', value }])),
  slots
} as TreeNode)

/** A part that opens and closes, its summary the word and a paragraph inside. */
const disclosure = (locale: string, word: string): TreeNode => widget('shade:disclosure', { summary: { [locale]: word } }, { content: [element('p', [text(word, locale)])] })

/** A tab named `label`, a paragraph inside. */
const tab = (locale: string, label: string, word: string): TreeNode => widget('shade:tab', { label: { [locale]: label } }, { content: [element('p', [text(word, locale)])] })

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
  { kind: 'code', group: 'text', create: (locale, word) => element('code', [text(word, locale)]) },
  // A code sample, highlighted for its language when the page renders (UI review 6c).
  { kind: 'codeBlock', group: 'text', create: (locale, word) => widget('shade:code', { code: { [locale]: word }, language: 'plain' }) },
  { kind: 'descriptionList', group: 'text', create: (locale, word) => element('dl', [element('dt', [text(word, locale)]), element('dd', [text(word, locale)])]) },
  { kind: 'table', group: 'text', create: (locale, word) => element('table', [
    element('thead', [element('tr', [element('th', [text(word, locale)], { scope: 'col' }), element('th', [text(word, locale)], { scope: 'col' })])]),
    element('tbody', [element('tr', [element('td', [text(word, locale)]), element('td', [text(word, locale)])])])
  ]) },
  { kind: 'image', group: 'media', create: locale => element('img', [], { alt: { [locale]: '' } }) },
  { kind: 'figure', group: 'media', create: (locale, word) => element('figure', [element('img', [], { alt: { [locale]: '' } }), element('figcaption', [text(word, locale)])]) },
  { kind: 'video', group: 'media', create: () => element('video', [], { controls: true, preload: 'metadata' }) },
  { kind: 'icon', group: 'media', create: () => widget('shade:icon', { name: 'star' }) },
  // With the site's Link class (UI review 6c), which the editor adds to the styles the first time.
  { kind: 'link', group: 'actions', create: (locale, word) => ({ ...element('a', [text(word, locale)], { href: '/' }), classes: [LINK_CLASS] }) as TreeNode },
  { kind: 'button', group: 'actions', create: (locale, word) => element('button', [text(word, locale)], { type: 'button' }) },
  { kind: 'disclosure', group: 'widgets', create: disclosure },
  { kind: 'accordion', group: 'widgets', create: (locale, word) => widget('shade:accordion', {}, { items: [disclosure(locale, word), disclosure(locale, word)] }) },
  { kind: 'tabs', group: 'widgets', create: (locale, word) => widget('shade:tabs', {}, { tabs: [tab(locale, `${word} 1`, word), tab(locale, `${word} 2`, word)] }) },
  { kind: 'modeSwitch', group: 'widgets', create: () => widget('shade:mode-switch', {}) },
  { kind: 'pauseMotion', group: 'widgets', create: () => widget('shade:pause-motion', {}) },
  { kind: 'dialog', group: 'widgets', create: (locale, word) => widget('shade:dialog', { label: { [locale]: word }, title: { [locale]: word } }, { content: [element('p', [text(word, locale)])] }) },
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
  ['strong', 'em', 'span', 'small', 'mark', 'code', 'kbd']
]

/** The tags `tag` may be switched to (itself among them), or only itself. */
export const tagChoices = (tag: string): readonly string[] => TAG_FAMILIES.find(family => family.includes(tag)) ?? [tag]

/** The attributes the settings panel offers for `tag`: its own, then an id, a title, an accessible name and whether it is the current one. */
export function attributesOf(tag: string): [string, AttributeSpec][] {
  const own = Object.entries(tagSpec(tag)?.attributes ?? {})
  const global = (['id', 'title', 'aria-label', 'aria-hidden', 'aria-current'] as const).map(name => [name, GLOBAL_ATTRIBUTES[name]!] as [string, AttributeSpec])
  return [...own, ...global]
}

/** Icons by an element's tag, for the structure's rows; one for a whole family of tags (h1–h6). */
const TAG_ICONS: Readonly<Record<string, string>> = {
  section: 'i-lucide-rectangle-horizontal', div: 'i-lucide-square', main: 'i-lucide-layout-template', header: 'i-lucide-panel-top',
  footer: 'i-lucide-panel-bottom', nav: 'i-lucide-menu', article: 'i-lucide-file-text', aside: 'i-lucide-panel-right',
  p: 'i-lucide-pilcrow', a: 'i-lucide-link', img: 'i-lucide-image', picture: 'i-lucide-image', video: 'i-lucide-video', audio: 'i-lucide-music',
  ul: 'i-lucide-list', ol: 'i-lucide-list', li: 'i-lucide-dot', blockquote: 'i-lucide-quote', code: 'i-lucide-code', pre: 'i-lucide-code',
  strong: 'i-lucide-bold', b: 'i-lucide-bold', em: 'i-lucide-italic', i: 'i-lucide-italic', table: 'i-lucide-table', hr: 'i-lucide-minus',
  button: 'i-lucide-mouse-pointer-click', form: 'i-lucide-form-input', input: 'i-lucide-text-cursor-input', textarea: 'i-lucide-text-cursor-input',
  select: 'i-lucide-text-cursor-input', label: 'i-lucide-type'
}
/** Icons by a node's type, for what isn't an element. */
const TYPE_ICONS: Readonly<Record<string, string>> = {
  text: 'i-lucide-type', if: 'i-lucide-git-branch', each: 'i-lucide-repeat', island: 'i-lucide-sparkles', embed: 'i-lucide-code-xml',
  component: 'i-lucide-component', slot: 'i-lucide-square-dashed', list: 'i-lucide-corner-down-right'
}

/** The icon of a structure row by its type (`OutlineRow.type`: an element's tag, else the node's type, `list` for a list). */
export function rowIcon(type: string): string {
  if (/^h[1-6]$/.test(type)) return 'i-lucide-heading'
  return TYPE_ICONS[type] ?? TAG_ICONS[type] ?? 'i-lucide-square'
}

/**
 * The few words after a structure row's name, to tell rows apart without repeating what the rows below say: a text's
 * words; an element's classes (by `className`); a folded element's text, since its text rows are hidden; nothing for
 * an unfolded element (its text rows show it) nor for an If, an Each or an island.
 */
export function rowSummary(node: TreeNode, folded: boolean, locale: string, className: (id: string) => string): string {
  if (node.type === 'text') return textOf(node, locale)
  if (node.type === 'if' || node.type === 'each' || node.type === 'island') return ''
  if (node.type === 'element' && node.classes?.length) return node.classes.map(className).join(' ')
  return folded ? textOf(node, locale) : ''
}

/** An item of the element menu, as the admin's dropdown and context menus take it. */
export interface MenuItem {
  label: string
  icon?: string
  /** Its keyboard shortcut, as keys (`meta` is Ctrl, or ⌘ on a Mac). */
  kbds?: string[]
  disabled?: boolean
  color?: 'error'
  onSelect: () => void
}

/** Where an attribute's field is in the settings: most in the main list; the rarely used ones in a closed section. */
const SETTING_SECTIONS: Readonly<Record<string, 'accessibility' | 'advanced'>> = {
  'aria-label': 'accessibility', 'aria-hidden': 'accessibility', 'aria-current': 'accessibility', 'aria-pressed': 'accessibility', 'role': 'accessibility',
  'id': 'advanced', 'title': 'advanced', 'rel': 'advanced', 'hreflang': 'advanced', 'download': 'advanced', 'loading': 'advanced',
  'decoding': 'advanced', 'sizes': 'advanced', 'autocomplete': 'advanced', 'headers': 'advanced', 'scope': 'advanced', 'abbr': 'advanced',
  'media': 'advanced', 'cite': 'advanced'
}

/**
 * The one value of an attribute that is on or off (`aria-hidden="true"`): a list of one fixed value, shown as a switch
 * that sets it or takes it out. Null for any other attribute.
 */
export const flagOf = (spec: AttributeSpec): string | null =>
  spec.kind === 'enum' && spec.values.length === 1 && !spec.bindable ? spec.values[0]! : null

/** The section an attribute's field goes in. */
export const settingSection = (name: string): 'main' | 'accessibility' | 'advanced' => SETTING_SECTIONS[name] ?? 'main'
