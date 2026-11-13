import { beforeAll, describe, expect, it, vi } from 'vitest'
import { SCHEMA_VERSION, type NodeTree } from '@shadestack/tree'
import type { Interaction } from '@shadestack/interactions'
import { emptyStyleSheet, type StyleSheet } from '@shadestack/styles'
import type { HistoryOptions } from '../../../admin/editor/useHistory.ts'

/*
 * Undo and redo in the website editor. Nuxt's auto-imports (`ref`, `computed`) are plain stand-ins here, as in
 * useSaving.test.ts.
 */

const ref = <T>(value: T) => ({ value })
const computed = <T>(get: () => T) => ({ get value() { return get() } })

let useHistory: typeof import('../../../admin/editor/useHistory.ts').useHistory
beforeAll(async () => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  useHistory = (await import('../../../admin/editor/useHistory.ts')).useHistory
})

const treeOf = (text: string): NodeTree => ({ version: SCHEMA_VERSION, nodes: [{ id: 'p', type: 'element', tag: 'p', children: [{ id: 't', type: 'text', value: { kind: 'literal', value: { en: text } } }] }] } as NodeTree)

function editor() {
  const start = treeOf('Hello')
  const editable = ref(true)
  const draft = ref(start)
  const sheet = ref<StyleSheet>(emptyStyleSheet())
  const sendChange = vi.fn()
  const options = {
    editable, role: ref('design'), draft, saved: ref(start), sheet, interactions: ref<readonly Interaction[]>([]),
    selected: ref(new Set<string>()), select: () => {}, sendChange, t: (key: string) => key, toast: { add: vi.fn() }
  } as unknown as HistoryOptions
  return { history: useHistory(options), editable, draft, sheet, sendChange }
}

describe('useHistory', () => {
  it('undoes and redoes a change', () => {
    const { history, draft } = editor()
    const changed = treeOf('Changed')
    expect(history.change(() => ({ tree: changed, operations: null }))).toBe(true)
    history.undo()
    expect(draft.value).not.toBe(changed)
    history.redo()
    expect(draft.value).toBe(changed)
  })

  it('leaves the draft and the styles as they are while a version is shown (read-only)', () => {
    const { history, editable, draft, sheet, sendChange } = editor()
    const changed = treeOf('Changed')
    history.change(() => ({ tree: changed, operations: null }))
    sendChange.mockClear()
    const styles = sheet.value
    editable.value = false
    history.undo()
    expect(draft.value).toBe(changed)
    expect(sheet.value).toBe(styles)
    expect(sendChange).not.toHaveBeenCalled()

    // Back to editing, the undo is still there; then a redo while read-only does nothing either.
    editable.value = true
    history.undo()
    expect(draft.value).not.toBe(changed)
    editable.value = false
    history.redo()
    expect(draft.value).not.toBe(changed)
  })
})
