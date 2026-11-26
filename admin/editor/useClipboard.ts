import { findNode, idsIn, type NodeTree } from '@shadestack/tree'
import type { Interaction } from '@shadestack/interactions'
import type { StyleSheet } from '@shadestack/styles'
import { interactionsOf, ownStylesOf, playedIn, type OwnStyles } from '../../shared/copying.ts'
import { animationsFromClipboard, clipboardText, nodesFromClipboard, stylesFromClipboard, topSelected } from '../editor.ts'
import type { Readable, Toaster, Translate, Writable } from './context.ts'

export interface ClipboardOptions {
  draft: Writable<NodeTree>
  selected: Writable<Set<string>>
  remove: () => void
  insertAll: (nodes: readonly unknown[], styles?: OwnStyles, animations?: readonly Interaction[]) => void
  /** The styles, the animations and the id of the tree the nodes are in, for the own styles and animations that go with a copy. */
  sheet: Readable<StyleSheet>
  interactions: Readable<readonly Interaction[]>
  treeId: Readable<string>
  t: Translate
  toast: Toaster
}

/** Copy, cut and paste of the selected nodes, as JSON on the clipboard, so between pages too. */
export function useClipboard(options: ClipboardOptions) {
  const { draft, selected, remove, insertAll, sheet, interactions, treeId, t, toast } = options
  /** The last copy, for when the browser won't let the admin read the clipboard. */
  let copied = ''

  async function copy(): Promise<boolean> {
    const nodes = topSelected(draft.value, selected.value).map(copiedId => findNode(draft.value, copiedId)!.node)
    if (!nodes.length) return false
    const ids = idsIn(nodes)
    // An island's animation goes along only when a copied node plays it; the paste decides what its copies keep.
    const played = playedIn(nodes)
    const animations = interactionsOf(interactions.value, ids).filter(item => item.trigger.on !== 'action' || played.has(item.id))
    copied = clipboardText(nodes, ownStylesOf(sheet.value.local?.[treeId.value], ids), animations)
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
    insertAll(nodes, stylesFromClipboard(from), animationsFromClipboard(from))
  }

  return { copy, cut, paste }
}
