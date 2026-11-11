import type { Interaction } from '@shadestack/interactions'
import type { CanvasOperation } from '@shadestack/tree/canvas'
import type { StyleSheet } from '@shadestack/styles'
import type { NodeTree } from '@shadestack/tree'
import type { LibraryEntry } from '../../shared/components.ts'
import type { ComponentMeta } from '../ComponentPanel.vue'
import type DraftAccessibility from '../DraftAccessibility.vue'
import type { Readable, ShownVersion, Toaster, Translate, Writable } from './context.ts'

export interface PageEntry {
  id: string
  data: Record<string, unknown> & { title?: string, content?: NodeTree }
  /** As SHADE's collections API gives it: the latest version, and whether the page is live with newer changes. */
  meta: { latestVersionId: string | null, status?: 'draft' | 'published', hasUnpublishedChanges?: boolean }
}

/** One problem the accessibility check found: its element (on the page) when it has one. */
export interface AccessibilityIssue { rule: string, message: string, nodeId?: string }
/** What the accessibility check on a draft found (decision 0016), or why it couldn't check. */
export interface AccessibilityCheck { status: 'done' | 'invalid' | 'timeout' | 'failed', errors: AccessibilityIssue[], warnings: AccessibilityIssue[] }

/** The tree of a page that has none yet. */
export const EMPTY: NodeTree = { version: 2, nodes: [] }

export interface SavingOptions {
  id: Readable<string>
  componentName: Readable<string | null>
  isComponent: Readable<boolean>
  isPart: Readable<boolean>
  /** The collection of the entry being edited: pages, or headers and footers. */
  collection: Readable<string>
  editable: Readable<boolean>
  entry: Writable<PageEntry | null | undefined>
  component: Writable<LibraryEntry | null | undefined>
  refreshEntry: () => Promise<unknown>
  refreshLibrary: () => Promise<unknown>
  treeId: Readable<string>
  /** The tree, the styles, the interactions and a component's settings: as last saved, and as edited. */
  saved: Writable<NodeTree>
  draft: Writable<NodeTree>
  savedSheet: Writable<StyleSheet>
  sheet: Writable<StyleSheet>
  savedInteractions: Writable<readonly Interaction[]>
  interactions: Writable<readonly Interaction[]>
  savedMeta: Writable<ComponentMeta | null>
  meta: Writable<ComponentMeta | null>
  metaOf: (from: LibraryEntry | null | undefined) => ComponentMeta | null
  treeDirty: Readable<boolean>
  stylesDirty: Readable<boolean>
  interactionsDirty: Readable<boolean>
  metaDirty: Readable<boolean>
  dirty: Readable<boolean>
  /** The slots a component's tree places, in order. */
  placedSlots: Readable<string[]>
  mayPublish: Readable<boolean>
  showing: Writable<ShownVersion | null>
  selected: Writable<Set<string>>
  sendChange: (operations: CanvasOperation[] | null) => void
  /** Forgets the undo history: after the page is read again or a version restored, older states are no longer this page's. */
  resetHistory: () => void
  t: Translate
  toast: Toaster
  confirm: (props: { title: string, description?: string, confirmLabel?: string, danger?: boolean }) => Promise<boolean>
  apiErrorOf: (error: unknown) => { code?: string, issues?: { message: string }[] } | undefined
  errorMessage: (error: unknown) => string
}

/**
 * Saving, publishing and History (C8). Save keeps the interactions, the page or component and the styles, in that order;
 * Publish saves first and publishes the draft, or sends it for review; History shows a version on the canvas and
 * restores one.
 */
export function useSaving(options: SavingOptions) {
  const {
    id, componentName, isComponent, isPart, collection, editable, entry, component, refreshEntry, refreshLibrary, treeId,
    saved, draft, savedSheet, sheet, savedInteractions, interactions, savedMeta, meta, metaOf,
    treeDirty, stylesDirty, interactionsDirty, metaDirty, dirty, placedSlots, mayPublish, showing, selected, sendChange, resetHistory,
    t, toast, confirm, apiErrorOf, errorMessage
  } = options
  const saving = ref(false)
  const conflict = ref(false)

  /**
   * Saves the page, then the styles: in that order, since the styles keep local styles only of nodes a saved version of
   * the page has. When someone saved the page meanwhile, neither is saved.
   */
  /**
   * What the server stored is the saved tree. The draft becomes it only when nothing was typed while the save was on its
   * way (then the canvas shows it); what was typed meanwhile stays, unsaved, as the styles and interactions do.
   */
  function storedTree(sent: NodeTree, stored: NodeTree) {
    saved.value = stored
    if (draft.value !== sent) return
    draft.value = stored
    sendChange(null)
  }

  async function save() {
    // In conflict nothing is sent: Reload first (someone else saved the page).
    if (!editable.value || !dirty.value || saving.value || conflict.value || (!entry.value && !isComponent.value)) return
    saving.value = true
    try {
      // The interactions first, against the draft tree: the page's islands may play one this save adds (C7).
      if (interactionsDirty.value) {
        const sent = interactions.value
        const stored = await $fetch<Interaction[]>(`/api/plugins/website/interactions/${treeId.value}`, { method: 'PUT', body: { interactions: sent, tree: draft.value } })
        savedInteractions.value = stored
        if (interactions.value === sent) interactions.value = stored
      }
      if (isComponent.value && (treeDirty.value || metaDirty.value) && meta.value) {
        // The component: its tree and settings in one, its slots as its tree places them.
        const { slotLabels, ...settings } = meta.value
        const slots = Object.fromEntries(placedSlots.value.map(slot => [slot, { label: slotLabels[slot] ?? slot }]))
        const sent = draft.value
        const result = await $fetch<LibraryEntry>(`/api/plugins/website/components/${componentName.value}`, { method: 'PUT', body: { ...settings, slots, tree: sent } })
        component.value = result
        savedMeta.value = meta.value = metaOf(result)
        storedTree(sent, result.tree)
        await refreshLibrary()
      }
      if (!isComponent.value && treeDirty.value && entry.value) {
        const sent = draft.value
        const result = await $fetch<PageEntry>(`/api/collections/${collection.value}/${id.value}`, {
          method: 'PUT',
          body: { data: { ...entry.value.data, content: sent }, baseVersionId: entry.value.meta.latestVersionId }
        })
        entry.value = result
        storedTree(sent, result.data.content ?? EMPTY)
      }
      if (stylesDirty.value) {
        const sent = sheet.value
        const stored = await $fetch<StyleSheet>('/api/plugins/website/styles', { method: 'PUT', body: sent })
        // What the server stored is the saved styles; changes made while saving stay unsaved.
        savedSheet.value = stored
        if (sheet.value === sent) sheet.value = stored
      }
      toast.add({ title: isComponent.value ? t('website.editor.componentSaved') : t('website.editor.saved'), color: 'success' })
    } catch (error) {
      // A page saved by someone else meanwhile; a component's refusal says why (what pages still use).
      if (!isComponent.value && apiErrorOf(error)?.code === 'CONFLICT') conflict.value = true
      else toast.add({ title: t('website.editor.saveFailed'), description: errorMessage(error), color: 'error' })
    } finally {
      saving.value = false
    }
  }

  // ─── publishing, accessibility and history (C8) ──────────────────────────────────────────────────

  const publishing = ref(false)
  /** The side sheet open: none, Accessibility or History. */
  const sheetOpen = ref<'a11y' | 'history' | null>(null)
  const refusal = ref<string[]>([])
  /** What the check found on what was just published, when it has warnings: Accessibility lists them. */
  const published = ref<AccessibilityCheck | null>(null)
  const checks = useTemplateRef<InstanceType<typeof DraftAccessibility>>('checks')

  /**
   * Saves what is unsaved, then publishes the draft, or sends it for review. A refused publish opens Accessibility; so
   * does one with warnings, which never stop it (decision 0016), listing them with their elements.
   */
  async function publish() {
    if (publishing.value || !entry.value) return
    if (dirty.value) await save()
    if (dirty.value || conflict.value) return
    publishing.value = true
    refusal.value = []
    published.value = null
    try {
      if (mayPublish.value) {
        await $fetch(`/api/collections/${collection.value}/${id.value}/publish`, { method: 'POST', body: {} })
        toast.add({ title: isPart.value ? t('website.parts.published') : t('website.publish.published'), color: 'success' })
        await refreshEntry()
        await listWarnings()
      } else {
        await $fetch('/api/reviews', { method: 'POST', body: { collection: collection.value, id: id.value } })
        toast.add({ title: t('website.publish.submitted'), color: 'success' })
        await refreshEntry()
      }
    } catch (error) {
      const problem = apiErrorOf(error)
      if (problem?.code === 'VALIDATION' && problem.issues?.length) {
        refusal.value = problem.issues.map(issue => issue.message)
        sheetOpen.value = 'a11y'
        await nextTick()
        void checks.value?.check()
      } else {
        toast.add({ title: t('website.publish.failed'), description: errorMessage(error), color: 'error' })
      }
    } finally {
      publishing.value = false
    }
  }

  /**
   * The warnings of what was just published: the check a publish runs, on the saved tree (what was published), since a
   * publish's answer doesn't carry them. Accessibility opens only when there are some.
   */
  async function listWarnings() {
    try {
      const found = await $fetch<AccessibilityCheck>(`/api/plugins/website/${isPart.value ? 'parts' : 'pages'}/${id.value}/accessibility/check`, { method: 'POST', body: { tree: saved.value } })
      if (!found.warnings.length) return
      published.value = found
      sheetOpen.value = 'a11y'
    } catch (error) {
      toast.add({ title: isPart.value ? t('website.a11y.part.cannotCheck') : t('website.a11y.cannotCheck'), description: errorMessage(error), color: 'error' })
    }
  }

  /** Shows a version on the canvas, or the draft again (null). */
  function showVersion(version: ShownVersion | null) {
    showing.value = version
    sendChange(null)
  }
  watch(() => sheetOpen.value, (open) => {
    if (open !== 'history' && showing.value) showVersion(null)
    if (open !== 'a11y') published.value = null
  })

  /** After History restored a version: the page as it is now is the draft. */
  async function restored() {
    showing.value = null
    await refreshEntry()
    saved.value = draft.value = entry.value?.data.content ?? EMPTY
    selected.value = new Set()
    resetHistory()
    sendChange(null)
  }

  /** Reads the page again after someone else saved it: this editor's unsaved changes go. */
  async function reload() {
    if (dirty.value && !await confirm({ title: t('website.editor.reload.title'), description: t('website.editor.reload.description'), confirmLabel: t('website.editor.reload.confirm'), danger: true })) return
    await refreshEntry()
    saved.value = draft.value = entry.value?.data.content ?? EMPTY
    conflict.value = false
    selected.value = new Set()
    resetHistory()
    sendChange(null)
  }

  return { saving, conflict, publishing, sheetOpen, refusal, published, checks, save, publish, showVersion, restored, reload }
}
