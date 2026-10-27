import { findNode, type NodeTree, type TreeNode } from '@shadestack/tree'
import type { CanvasOperation } from '@shadestack/plugin-sdk/shared'

/*
 * The website editor's structure (editor plan C2), without Vue or the DOM: the rows of the structure panel, the
 * selection in page order, where a block goes when moved with the keyboard, what a change sends the canvas, the undo
 * history and the clipboard's format. Pages hold blocks only until C4 and C5 (decision 0014's block profile): every
 * node here is a block, its child blocks in the slot `children`.
 */

/** The slot a block's child blocks stand in. */
const CHILDREN = 'children'

/** Where a block goes, as the blocks' operations take it: inside `parentId` (null: the top level) at `index`. */
export interface BlockPosition {
  parentId: string | null
  index: number
}

/** A block's child blocks. */
export const childrenOf = (node: TreeNode): TreeNode[] => (node.type === 'component' ? node.slots?.[CHILDREN] ?? [] : [])

/** One row of the structure panel: a block, how deep it stands and where. */
export interface OutlineRow {
  id: string
  /** The block's type (its component). */
  type: string
  depth: number
  parentId: string | null
  index: number
  /** Whether it holds child blocks now. */
  hasChildren: boolean
  /** The types of the blocks it stands in, outermost first (for the nesting rules). */
  ancestors: string[]
}

/** Every block in page order, each with its depth; children of collapsed blocks are left out. */
export function outline(tree: NodeTree, collapsed: ReadonlySet<string> = new Set()): OutlineRow[] {
  const rows: OutlineRow[] = []
  const stack: { node: TreeNode, depth: number, parentId: string | null, index: number, ancestors: string[] }[] = tree.nodes.map((node, index) => ({ node, depth: 0, parentId: null, index, ancestors: [] })).reverse()
  while (stack.length) {
    const { node, depth, parentId, index, ancestors } = stack.pop()!
    const type = node.type === 'component' ? node.component : node.type
    const children = childrenOf(node)
    rows.push({ id: node.id, type, depth, parentId, index, hasChildren: children.length > 0, ancestors })
    if (collapsed.has(node.id)) continue
    for (let at = children.length - 1; at >= 0; at--) stack.push({ node: children[at]!, depth: depth + 1, parentId: node.id, index: at, ancestors: [...ancestors, type] })
  }
  return rows
}

/** The selected blocks in page order, without those inside another selected block (they go with it). */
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

/** Keyboard moves: up and down among its siblings, out of its parent, into the block before it. */
export type MoveDirection = 'up' | 'down' | 'out' | 'in'

/**
 * Where block `id` goes when moved `direction` (an index as the move operation counts it, after the block left its
 * place), or null when it can't go that way: first or last already, at the top level, or with no block before it. Into
 * the block before it means at the end of that block's children; whether that block may hold it is the nesting rules'
 * to say when the move is made.
 */
export function moveTarget(tree: NodeTree, id: string, direction: MoveDirection): BlockPosition | null {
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
      return before ? { parentId: before.id, index: childrenOf(before).length } : null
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

/**
 * Undo and redo over whole trees: the blocks' operations share what they leave alone, so a tree per step is cheap. At
 * most `limit` steps back; a new change clears what could be redone.
 */
export class History {
  private past: NodeTree[] = []
  private future: NodeTree[] = []
  constructor(private readonly limit = 100) {}

  /** Keeps `before`, the tree a change replaced. */
  record(before: NodeTree): void {
    this.past.push(before)
    if (this.past.length > this.limit) this.past.shift()
    this.future = []
  }

  /** The tree before `current`, or null with nothing to undo. */
  undo(current: NodeTree): NodeTree | null {
    const previous = this.past.pop()
    if (!previous) return null
    this.future.push(current)
    return previous
  }

  /** The tree `current` was undone from, or null with nothing to redo. */
  redo(current: NodeTree): NodeTree | null {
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

/** What the clipboard holds of copied blocks: plain JSON text, so another tab or page can paste it. */
const CLIPBOARD_KIND = 'shade:blocks'
const MAX_CLIPBOARD_BLOCKS = 100

/** Copied blocks as clipboard text. */
export function clipboardText(nodes: readonly TreeNode[]): string {
  return JSON.stringify({ kind: CLIPBOARD_KIND, v: 1, nodes })
}

/**
 * The blocks in clipboard text, or null for anything else (text copied elsewhere, too many blocks). What it gives is
 * still untrusted: the paste operation checks each block as any insert.
 */
export function blocksFromClipboard(text: string): unknown[] | null {
  if (!text.startsWith('{') || text.length > 2_000_000) return null
  try {
    const value = JSON.parse(text) as { kind?: unknown, v?: unknown, nodes?: unknown }
    if (value.kind !== CLIPBOARD_KIND || value.v !== 1 || !Array.isArray(value.nodes)) return null
    return value.nodes.length && value.nodes.length <= MAX_CLIPBOARD_BLOCKS ? value.nodes : null
  } catch {
    return null
  }
}
