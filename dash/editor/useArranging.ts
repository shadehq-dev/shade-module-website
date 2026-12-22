import { childrenIn, findNode, insertNode, listNames, moveNode, removeNode, type ListName, type NodeTree, type TreeNode, type TreeRules } from '@shadestack/tree'
import type { Interaction } from '@shadestack/interactions'
import type { StyleSheet } from '@shadestack/styles'
import { copiedInteractions, playedIn, withCopiedStyles, withRenamedPlays, type OwnStyles } from '../../shared/copying.ts'
import { insertOperation, listOfRow, listsOf, moveOperation, moveTarget, outline, topSelected, withNewIds, type MoveDirection, type NodePosition } from '../editor.ts'
import type { Readable, Translate, Writable } from './context.ts'
import type { Change } from './useHistory.ts'

export interface ArrangingOptions {
  change: (run: (tree: NodeTree) => Change) => boolean
  draft: Writable<NodeTree>
  selected: Writable<Set<string>>
  /** The list of an If or an Each, when its row is the one selected: what is added goes there. */
  currentList: Readable<ReturnType<typeof listOfRow>>
  rules: Readable<TreeRules>
  /** A component's slots, by its name. */
  slotsOf: (name: string) => string[]
  /** The styles, the id of the tree and whether they may be changed: a copy takes its nodes' own styles along. */
  sheet: Readable<StyleSheet>
  treeId: Readable<string>
  stylesEditable: Readable<boolean>
  /** The tree's animations and whether they may be changed: a copy takes the animations of its nodes along. */
  interactions: Readable<readonly Interaction[]>
  motionEditable: Readable<boolean>
  t: Translate
}

/** Arranging the tree: where new nodes go, and inserting, duplicating, removing and moving them. */
export function useArranging(options: ArrangingOptions) {
  const { change, draft, selected, currentList, rules, slotsOf, sheet, treeId, stylesEditable, interactions, motionEditable, t } = options

  /**
   * The copies of `animations` (the source tree's) that go with the nodes copied (`ids`, old to new): their
   * `playInteraction`s in `copies` (changed in place) renamed to match. Undefined when none go or they may not change.
   */
  function copyAnimations(copies: readonly unknown[], animations: readonly Interaction[], ids: ReadonlyMap<string, string>): readonly Interaction[] | undefined {
    if (!motionEditable.value) return undefined
    const copied = copiedInteractions(animations, ids, interactions.value.map(item => item.id), playedIn(copies))
    if (!copied.interactions.length) return undefined
    withRenamedPlays(copies, copied.renamed)
    return [...interactions.value, ...copied.interactions]
  }

  /**
   * Where `nodes` go: at the end of the selected list of an If or an Each; inside the last selected element (or If, or
   * Each: its first list), at its end, when it may hold them (a section takes a heading); else right after it (a heading
   * after a heading); with nothing selected, at the end of the page. Null when the nesting rules allow neither.
   */
  function placeFor(tree: NodeTree, nodes: readonly unknown[]): NodePosition | null {
    const list = currentList.value
    const owner = list ? findNode(tree, list.nodeId)?.node : null
    const last = topSelected(tree, selected.value).at(-1)
    const found = last ? findNode(tree, last) : null
    const fits = (position: NodePosition) => {
      try {
        nodes.reduce<NodeTree>((next, node, offset) => insertNode(next, withNewIds(node) as TreeNode, { ...position, index: position.index + offset }, rules.value), tree)
        return true
      } catch {
        return false
      }
    }
    const into = (node: TreeNode, list: ListName): NodePosition => ({ parentId: node.id, list, index: childrenIn(node, list).length })
    const first = found ? firstList(found.node) : undefined
    const candidates: NodePosition[] = owner && list
      ? [into(owner, list.list)]
      : !found
          ? [{ parentId: null, index: tree.nodes.length }]
          : [...(first ? [into(found.node, first)] : []), { parentId: found.parentId, list: found.list, index: found.index + 1 }]
    return candidates.find(fits) ?? null
  }

  /** The list something goes into when it goes inside `node`: an element's children, an If's `then`, an instance's first slot. */
  function firstList(node: TreeNode): ListName | undefined {
    return node.type === 'component' ? listsOf(node, slotsOf)[0] : listNames(node)[0]
  }

  /**
   * Inserts `nodes` (new ones, or pasted ones under new ids) where `placeFor` says, and selects them. `styles`: the own
   * styles the pasted nodes had (by their old ids), which their copies get, when styles may be changed here; `animations`
   * the ones that went with them, which their copies get when animations may be changed here.
   */
  function insertAll(nodes: readonly unknown[], styles: OwnStyles = {}, animations: readonly Interaction[] = []) {
    change((tree) => {
      const position = placeFor(tree, nodes)
      if (!position) throw new Error(t('website.editor.noPlace'))
      const copied = new Map<string, string>()
      const copies = nodes.map(given => withNewIds(given, copied) as TreeNode)
      const withAnimations = copyAnimations(copies, animations, copied)
      let next = tree
      copies.forEach((node, offset) => {
        next = insertNode(next, node, { ...position, index: position.index + offset }, rules.value)
      })
      const ids = copies.map(node => node.id)
      const withStyles = stylesEditable.value ? withCopiedStyles(sheet.value, treeId.value, styles, copied) : undefined
      return { tree: next, operations: ids.map(inserted => insertOperation(next, inserted)), select: ids, ...(withStyles ? { sheet: withStyles } : {}), ...(withAnimations ? { interactions: withAnimations } : {}) }
    })
  }

  function remove() {
    change((tree) => {
      const ids = topSelected(tree, selected.value)
      return { tree: ids.reduce((next, removed) => removeNode(next, removed), tree), operations: ids.map(removed => ({ op: 'remove' as const, id: removed })), select: [] }
    })
  }

  function duplicate() {
    change((tree) => {
      const copied = new Map<string, string>()
      const originals = topSelected(tree, selected.value)
      const nodes = originals.map(original => withNewIds(findNode(tree, original)!.node, copied) as TreeNode)
      const withAnimations = copyAnimations(nodes, interactions.value, copied)
      let next = tree
      originals.forEach((original, at) => {
        const found = findNode(next, original)!
        next = insertNode(next, nodes[at]!, { parentId: found.parentId, list: found.list, index: found.index + 1 }, rules.value)
      })
      const copies = nodes.map(node => node.id)
      const withStyles = stylesEditable.value ? withCopiedStyles(sheet.value, treeId.value, sheet.value.local?.[treeId.value] ?? {}, copied) : undefined
      return { tree: next, operations: inPageOrder(next, copies).map(copy => insertOperation(next, copy)), select: copies, ...(withStyles ? { sheet: withStyles } : {}), ...(withAnimations ? { interactions: withAnimations } : {}) }
    })
  }

  /** `ids` in the order they stand in `tree`, so inserting them in turn on the canvas builds the same tree. */
  function inPageOrder(tree: NodeTree, ids: readonly string[]): string[] {
    const order = outline(tree).map(row => row.id)
    return [...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b))
  }

  function move(nodeId: string, position: NodePosition) {
    change((tree) => {
      const next = moveNode(tree, nodeId, position, rules.value)
      return { tree: next, operations: [moveOperation(next, nodeId)], select: [nodeId] }
    })
  }

  function moveSelected(direction: MoveDirection) {
    const ids = topSelected(draft.value, selected.value)
    if (ids.length !== 1) return
    const position = moveTarget(draft.value, ids[0]!, direction)
    if (position) move(ids[0]!, position)
  }

  return { placeFor, firstList, insertAll, remove, duplicate, move, moveSelected }
}
