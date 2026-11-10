import { findNode, type NodeTree } from '@shadestack/tree'
import { clipboardText, nodesFromClipboard, topSelected } from '../editor.ts'
import type { Toaster, Translate, Writable } from './context.ts'

export interface ClipboardOptions {
  draft: Writable<NodeTree>
  selected: Writable<Set<string>>
  remove: () => void
  insertAll: (nodes: readonly unknown[]) => void
  t: Translate
  toast: Toaster
}

/** Copy, cut and paste of the selected nodes, as JSON on the clipboard, so between pages too. */
export function useClipboard(options: ClipboardOptions) {
  const { draft, selected, remove, insertAll, t, toast } = options
  /** The last copy, for when the browser won't let the admin read the clipboard. */
  let copied = ''

  async function copy(): Promise<boolean> {
    const nodes = topSelected(draft.value, selected.value).map(copiedId => findNode(draft.value, copiedId)!.node)
    if (!nodes.length) return false
    copied = clipboardText(nodes)
    await navigator.clipboard?.writeText(copied).catch(() => {})
    toast.add({ title: t('website.editor.copied', nodes.length), color: 'neutral' })
    return true
  }

  async function cut() {
    if (await copy()) remove()
  }

  async function paste() {
    const text = await navigator.clipboard?.readText().catch(() => copied) ?? copied
    const nodes = nodesFromClipboard(text) ?? nodesFromClipboard(copied)
    if (!nodes) {
      toast.add({ title: t('website.editor.nothingToPaste'), color: 'neutral' })
      return
    }
    insertAll(nodes)
  }

  return { copy, cut, paste }
}
