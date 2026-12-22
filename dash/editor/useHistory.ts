import type { Interaction } from '@shadestack/interactions'
import type { CanvasOperation } from '@shadestack/tree/canvas'
import { validateStyles, type StyleSheet } from '@shadestack/styles'
import { editProblems, findNode, type EditorRole, type NodeTree } from '@shadestack/tree'
import { History } from '../editor.ts'
import type { Readable, Toaster, Translate, Writable } from './context.ts'

/** What one step of the history holds: the tree and the styles, so undo takes back either. */
interface EditorState { tree: NodeTree, sheet: StyleSheet, interactions: readonly Interaction[] }

/** What a change to the tree, the styles or the interactions leaves behind. */
export interface Change {
  tree: NodeTree
  /** What the canvas is sent; null sends it the whole tree. */
  operations: CanvasOperation[] | null
  /** What is selected after it. */
  select?: string[]
  /** The styles after it, when it changes them. */
  sheet?: StyleSheet
  /** The tree's interactions after it, when it changes them (C7). */
  interactions?: readonly Interaction[]
}

export interface HistoryOptions {
  editable: Readable<boolean>
  role: Readable<EditorRole>
  draft: Writable<NodeTree>
  saved: Writable<NodeTree>
  sheet: Writable<StyleSheet>
  interactions: Writable<readonly Interaction[]>
  selected: Writable<Set<string>>
  select: (ids: string[]) => void
  sendChange: (operations: CanvasOperation[] | null) => void
  t: Translate
  toast: Toaster
}

/** Changes, undo and redo: every change to the page goes through `change`, which keeps it for undo and tells the canvas. */
export function useHistory(options: HistoryOptions) {
  const { editable, role, draft, saved, sheet, interactions, selected, select, sendChange, t, toast } = options
  const history = new History<EditorState>()
  /** Bumped on every change, so the undo and redo buttons follow the history. */
  const steps = ref(0)
  const canUndo = computed(() => steps.value >= 0 && history.canUndo)
  const canRedo = computed(() => steps.value >= 0 && history.canRedo)

  /**
   * Makes a change: kept for undo, sent to the canvas. What the page's rules or the styles' checks (`validateStyles`)
   * refuse is said, and changes nothing.
   */
  function change(run: (tree: NodeTree) => Change): boolean {
    if (!editable.value) return false
    const before = draft.value
    let result: Change
    let styles = sheet.value
    try {
      result = run(before)
      // Beyond the role, or past a lock of the saved page: refused as the save would refuse it (C6).
      const problem = result.tree !== before && role.value !== 'design' ? editProblems(saved.value, result.tree, role.value)[0] : undefined
      if (problem) throw new Error(t(`website.locks.problems.${problem.code}`, { field: problem.field ?? '' }))
      if (result.sheet && result.sheet !== styles) {
        const checked = validateStyles(result.sheet)
        if (!checked.ok) throw new Error(checked.issues[0]!.message)
        styles = checked.styles
      }
    } catch (error) {
      toast.add({ title: t('website.editor.cannotDoThat'), description: error instanceof Error ? error.message : String(error), color: 'warning' })
      return false
    }
    const moved = result.interactions ?? interactions.value
    if (result.tree === before && styles === sheet.value && moved === interactions.value) return false
    history.record({ tree: before, sheet: sheet.value, interactions: interactions.value })
    steps.value++
    if (result.tree !== before) {
      draft.value = result.tree
      sendChange(result.operations)
    }
    sheet.value = styles
    interactions.value = moved
    if (result.select) select(result.select)
    return true
  }

  /** Puts back a state of the history: the tree (sent whole to the canvas when it differs) and the styles. */
  function restore(state: EditorState) {
    steps.value++
    if (state.tree !== draft.value) {
      draft.value = state.tree
      selected.value = new Set([...selected.value].filter(selectedId => findNode(state.tree, selectedId)))
      sendChange(null)
    }
    sheet.value = state.sheet
    interactions.value = state.interactions
  }

  /** Neither while read-only (a version shown): the draft and the styles stay as they are meanwhile. */
  function undo() {
    if (!editable.value) return
    const previous = history.undo({ tree: draft.value, sheet: sheet.value, interactions: interactions.value })
    if (previous) restore(previous)
  }

  function redo() {
    if (!editable.value) return
    const next = history.redo({ tree: draft.value, sheet: sheet.value, interactions: interactions.value })
    if (next) restore(next)
  }

  /** Starts the history over (the page read again, a version restored). */
  function reset() {
    history.clear()
    steps.value++
  }

  return { change, undo, redo, canUndo, canRedo, reset }
}
