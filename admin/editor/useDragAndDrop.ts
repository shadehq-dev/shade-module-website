import type { Readable, Writable } from './context.ts'
import { childrenIn, findNode, moveNode, type ListName, type NodeTree, type TreeNode, type TreeRules } from '@shadestack/tree'
import { outline, type NodePosition } from '../editor.ts'
import type { DropZone } from '../StructurePanel.vue'

export interface DragAndDropOptions {
  editable: Readable<boolean>
  draft: Writable<NodeTree>
  rules: Readable<TreeRules>
  slotsOf: (name: string) => string[]
  firstList: (node: TreeNode) => ListName | undefined
  move: (nodeId: string, position: NodePosition) => void
}

/** Dragging nodes in the structure panel: where a drop lands, whether the nesting rules allow it, and the move. */
export function useDragAndDrop(options: DragAndDropOptions) {
  const { editable, draft, rules, slotsOf, firstList, move } = options

  /** Where a drop `zone` of row `target` puts node `dragged`, as the move operation counts (after it left its place). */
  function dropPosition(dragged: string, target: string, zone: DropZone): NodePosition | null {
    const row = outline(draft.value, new Set(), slotsOf).find(item => item.id === target)
    const from = findNode(draft.value, dragged)
    if (!row || !from) return null
    // A list's row takes a drop inside it only: at its end.
    if (row.type === 'list') {
      const owner = findNode(draft.value, row.parentId!)?.node
      return zone === 'inside' && owner ? { parentId: owner.id, list: row.list, index: childrenIn(owner, row.list).length } : null
    }
    if (zone === 'inside') {
      const node = findNode(draft.value, row.id)!.node
      const list = firstList(node)
      return list ? { parentId: row.id, list, index: childrenIn(node, list).length } : null
    }
    const index = zone === 'before' ? row.index : row.index + 1
    // Leaving a place before it in the same list moves it one up.
    return { parentId: row.parentId, list: row.list, index: from.parentId === row.parentId && from.list === row.list && from.index < index ? index - 1 : index }
  }

  /** Whether the nesting rules let `dragged` stand there (never inside itself): the move is tried, and kept only if it may. */
  function allowed(dragged: string, target: string, zone: DropZone): boolean {
    if (!editable.value) return false
    const position = dropPosition(dragged, target, zone)
    if (!position) return false
    try {
      moveNode(draft.value, dragged, position, rules.value)
      return true
    } catch {
      return false
    }
  }

  function onDrop(dragged: string, target: string, zone: DropZone) {
    const position = dropPosition(dragged, target, zone)
    if (position) move(dragged, position)
  }

  return { allowed, onDrop }
}
