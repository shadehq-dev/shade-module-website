import { findNode, idsIn, type NodeTree } from '@shadestack/tree'
import type { StyleSheet } from '@shadestack/styles'
import { ownStylesOf, type OwnStyles } from '../../shared/copying.ts'
import { clipboardText, nodesFromClipboard, stylesFromClipboard, topSelected } from '../editor.ts'
import type { Readable, Toaster, Translate, Writable } from './context.ts'

export interface ClipboardOptions {
  draft: Writable<NodeTree>
  selected: Writable<Set<string>>
  remove: () => void
  insertAll: (nodes: readonly unknown[], styles?: OwnStyles) => void
  /** The styles and the id of the tree the nodes are in, for the own styles that go with a copy. */
  sheet: Readable<StyleSheet>
  treeId: Readable<string>
  t: Translate
  toast: Toaster
}

/** Copy, cut and paste of the selected nodes, as JSON on the clipboard, so between pages too. */
export function useClipboard(options: ClipboardOptions) {
  const { draft, selected, remove, insertAll, sheet, treeId, t, toast } = options
  /** The last copy, for when the browser won't let the admin read the clipboard. */
  let copied = ''

  async function copy(): Promise<boolean> {
    const nodes = topSelected(draft.value, selected.value).map(copiedId => findNode(draft.value, copiedId)!.node)
    if (!nodes.length) return false
    copied = clipboardText(nodes, ownStylesOf(sheet.value.local?.[treeId.value], idsIn(nodes)))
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
    const from = nodesFromClipboard(text) ? text : copied
    if (!nodes) {
      toast.add({ title: t('website.editor.nothingToPaste'), color: 'neutral' })
      return
    }
    insertAll(nodes, stylesFromClipboard(from))
  }

  return { copy, cut, paste }
}
